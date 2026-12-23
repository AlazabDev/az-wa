import { supabaseRuntimeAdmin as db } from "@/integrations/supabase/client.server";
import {
  matchesNotifySecret, parseNextcloudNotification, readNextcloudNotification,
  NEXTCLOUD_NOTIFICATION_TEMPLATE,
} from "./nextcloud-notify";

const KEYS = [
  "NEXTCLOUD_NOTIFY_SECRET", "NEXTCLOUD_NOTIFY_DEFAULT_NUMBER_ID",
  "NEXTCLOUD_WEBHOOK_DEFAULT_RECIPIENT", "NEXTCLOUD_BASE_FOLDER", "NEXTCLOUD_NOTIFY_ENABLED",
] as const;

async function settingsForOrg(org: string) {
  const { data, error } = await db.from("system_settings").select("key,value")
    .eq("organization_id", org).in("key", KEYS.map((key) => "config." + key));
  if (error) throw new Error("Notification settings unavailable");
  const map = new Map<string, { value?: string; secret_reference?: string }>(
    (data ?? []).map((row) => [String(row.key), row.value]),
  );
  const value = (key: typeof KEYS[number]) => map.get("config." + key)?.value as string | undefined;
  return {
    enabled: value("NEXTCLOUD_NOTIFY_ENABLED") === "true",
    secretReference: map.get("config.NEXTCLOUD_NOTIFY_SECRET")?.secret_reference as string | undefined,
    sender: value("NEXTCLOUD_NOTIFY_DEFAULT_NUMBER_ID"),
    recipient: value("NEXTCLOUD_WEBHOOK_DEFAULT_RECIPIENT"),
    folder: value("NEXTCLOUD_BASE_FOLDER") || "AzWA/media",
  };
}

async function resolveNotificationRoute(org: string, settings: Awaited<ReturnType<typeof settingsForOrg>>) {
  const recipient = settings.recipient?.replace(/^\+/, "").replace(/[\s()-]/g, "") ?? "";
  if (!settings.sender || !/^\d{7,15}$/.test(recipient)) return null;
  const { data: number, error: numberError } = await db.from("whatsapp_numbers")
    .select("id,waba_id").eq("id", settings.sender).eq("organization_id", org)
    .eq("status", "active").eq("is_enabled", true).maybeSingle();
  if (numberError) throw new Error("Sender lookup failed");
  if (!number) return null;
  const { data: channel, error: channelError } = await db.from("contact_channels")
    .select("contact_id").eq("organization_id", org).eq("channel_type", "whatsapp")
    .eq("normalized_address", recipient).maybeSingle();
  if (channelError) throw new Error("Recipient lookup failed");
  if (!channel) return null;
  const { data: contact, error: contactError } = await db.from("contacts")
    .select("id,display_name").eq("id", channel.contact_id).eq("organization_id", org)
    .eq("status", "active").maybeSingle();
  if (contactError) throw new Error("Contact lookup failed");
  if (!contact) return null;
  const { data: template, error: templateError } = await db.from("templates")
    .select("id,components,category").eq("organization_id", org).eq("waba_id", number.waba_id)
    .eq("name", NEXTCLOUD_NOTIFICATION_TEMPLATE).eq("language", "ar")
    .ilike("status", "approved").maybeSingle();
  if (templateError) throw new Error("Template lookup failed");
  if (!template || String(template.category).toUpperCase() !== "UTILITY" || !Array.isArray(template.components)) return null;
  const body = template.components.find((component: { type: string }) => component.type.toUpperCase() === "BODY");
  const placeholders = typeof body?.text === "string" ? body.text.match(/\{\{\d+\}\}/g) : null;
  if (placeholders?.join(",") !== "{{1}},{{2}},{{3}},{{4}}") return null;
  return { number, recipient, contact };
}

export async function readNextcloudNotifyStatus(org: string) {
  const settings = await settingsForOrg(org);
  const destination = await resolveNotificationRoute(org, settings);
  return { enabled: settings.enabled, secretConfigured: Boolean(settings.secretReference?.startsWith("vault:")),
    destinationReady: Boolean(destination) };
}

export async function setNextcloudNotifyEnabled(org: string, enabled: boolean) {
  if (enabled) {
    const status = await readNextcloudNotifyStatus(org);
    if (!status.secretConfigured || !status.destinationReady) throw new Error("Notification credentials, sender, recipient or approved template are unavailable");
  }
  const { error } = await db.rpc("backend_set_runtime_setting", {
    p_organization_id: org, p_key: "NEXTCLOUD_NOTIFY_ENABLED", p_value: String(enabled),
    p_is_secret: false, p_description: "Enable Nextcloud file notifications to configured WhatsApp contact",
  });
  if (error) throw new Error("Unable to update notification setting");
}

export async function handleNextcloudNotify(request: Request): Promise<Response> {
  try {
    // A single explicitly configured provider binding, not a caller-selected organization.
    const { data: bindings, error: bindingError } = await db.from("system_settings")
      .select("organization_id").eq("key", "config.NEXTCLOUD_NOTIFY_SECRET").limit(2);
    const binding = bindings?.[0];
    if (bindingError || bindings?.length !== 1 || !binding) return Response.json({ error: "unavailable" }, { status: 503 });
    const org = String(binding.organization_id);
    const settings = await settingsForOrg(org);
    if (!settings.secretReference?.startsWith("vault:")) return Response.json({ error: "unavailable" }, { status: 503 });
    const { data: secret, error: secretError } = await db.rpc("backend_decrypt_secret_reference", { p_secret_reference: settings.secretReference });
    if (secretError || typeof secret !== "string" || !secret) return Response.json({ error: "unavailable" }, { status: 503 });
    // Only accept secrets in a header, never a query string or payload.
    if (!matchesNotifySecret(request.headers.get("x-notify-secret"), secret)) {
      return Response.json({ error: "unauthorized" }, { status: 401 });
    }
    if (!settings.enabled) return Response.json({ status: "disabled" }, { status: 409 });
    let body: unknown;
    try { body = await readNextcloudNotification(request); }
    catch (error) {
      return Response.json({ error: "invalid_payload" }, { status: error instanceof Error && error.message === "payload_too_large" ? 413 : 400 });
    }
    const event = parseNextcloudNotification(body, settings.folder);
    if (!event) return Response.json({ status: "ignored" });
    const destination = await resolveNotificationRoute(org, settings);
    if (!destination) return Response.json({ error: "notification_route_unavailable" }, { status: 503 });
    const name = String(destination.contact.display_name || "عميل العزب").replace(/\s+/g, " ").slice(0, 120);
    const { data, error } = await db.rpc("backend_create_outbox", {
      p_whatsapp_number_id: destination.number.id,
      p_recipient_address: destination.recipient,
      p_message_type: "template",
      p_idempotency_key: event.idempotencyKey,
      p_contact_id: destination.contact.id,
      p_request_payload: {
        messaging_product: "whatsapp", to: destination.recipient, type: "template",
        template: {
          name: NEXTCLOUD_NOTIFICATION_TEMPLATE, language: { code: "ar" },
          components: [{ type: "body", parameters: [name, event.kind, event.detail, event.date]
            .map((text) => ({ type: "text", text })) }],
        },
      },
    });
    if (error || !data) return Response.json({ error: "queue_unavailable" }, { status: 503 });
    return Response.json({ status: "queued", outbox_id: data.outbox_id }, { status: 202 });
  } catch {
    return Response.json({ error: "notification_unavailable" }, { status: 503 });
  }
}
