import { createHash, randomUUID } from "node:crypto";

import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { META_WEBHOOK_CALLBACK_URL } from "./public-config";

export type WebhookEndpointRow = {
  id: string;
  organization_id: string;
  meta_app_id: string | null;
  meta_app_name: string | null;
  endpoint_type: string;
  url: string;
  status: string;
  verification_status: string | null;
  has_verify_token: boolean;
  verify_token_fingerprint: string | null;
  has_app_secret: boolean;
  app_secret_fingerprint: string | null;
  last_event_at: string | null;
  last_success_at: string | null;
  last_failure_at: string | null;
};

export type WebhookAdminContext = {
  organizationId: string;
  endpoints: WebhookEndpointRow[];
  storage: {
    configured: boolean;
    endpoint: string;
    folder: string;
    user: string;
    endpointReachable: boolean | null;
  };
};

type ServerContext = {
  userId: string;
  supabase: {
    from: (table: string) => any;
    rpc: (fn: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: any }>;
  };
};

type WebhookSecretRow = {
  webhook_endpoint_id: string;
  verify_token: string | null;
  app_secret: string | null;
};

function fingerprint(secret: string | null | undefined): string | null {
  if (!secret) return null;
  return createHash("sha256").update(secret).digest("hex").slice(0, 12);
}

async function requireOrganization(context: ServerContext, permission: string): Promise<string> {
  const { data: membership, error } = await (await import("@/integrations/supabase/client.server")).supabaseRuntimeAdmin
    .from("organization_members")
    .select("organization_id")
    .eq("user_id", context.userId)
    .eq("status", "active")
    .limit(1)
    .maybeSingle();

  if (error || !membership) throw new Error("No active organization membership");

  const organizationId = String(membership.organization_id);
  const { data: allowed, error: permissionError } = await context.supabase.rpc(
    "azwa_has_org_permission",
    { p_org_id: organizationId, p_permission: permission },
  );
  if (permissionError || !allowed) throw new Error("Forbidden");
  return organizationId;
}

async function storeCredential(input: {
  organizationId: string;
  metaAppId: string;
  type: "verify_token" | "app_secret";
  name: string;
  secret: string;
}): Promise<string> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin.rpc("backend_store_meta_credential", {
    p_organization_id: input.organizationId,
    p_credential_type: input.type,
    p_name: input.name,
    p_secret: input.secret,
    p_meta_app_id: input.metaAppId,
    p_scopes: [],
  });
  if (error || !data) throw new Error(error?.message ?? `Unable to store ${input.type}`);
  return String(data);
}

async function loadEndpointForOrg(endpointId: string, organizationId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as any;
  const { data, error } = await db
    .from("webhook_endpoints")
    .select(
      "id,organization_id,meta_app_id,endpoint_type,url,status,verification_status,verify_token_credential_id,app_secret_credential_id,last_event_at,last_success_at,last_failure_at",
    )
    .eq("id", endpointId)
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (error || !data) throw new Error(error?.message ?? "Webhook endpoint not found");
  return data;
}

export const loadWebhookAdminContext = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: Record<string, never>) => input)
  .handler(async ({ context }) => {
    const organizationId = await requireOrganization(
      context as unknown as ServerContext,
      "webhooks.read",
    );
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;

    const [
      { data: endpoints, error: endpointError },
      { data: apps, error: appError },
      secretsResult,
    ] = await Promise.all([
      db
        .from("webhook_endpoints")
        .select(
          "id,organization_id,meta_app_id,endpoint_type,url,status,verification_status,verify_token_credential_id,app_secret_credential_id,last_event_at,last_success_at,last_failure_at",
        )
        .eq("organization_id", organizationId)
        .order("created_at", { ascending: true }),
      db
        .from("meta_apps")
        .select("id,display_name,meta_app_id")
        .eq("organization_id", organizationId),
      supabaseAdmin.rpc("backend_list_webhook_secrets"),
    ]);

    if (endpointError) throw new Error(endpointError.message);
    if (appError) throw new Error(appError.message);
    if (secretsResult.error) throw new Error(secretsResult.error.message);

    const appById = new Map<string, { display_name: string | null; meta_app_id: string }>(
      (apps ?? []).map((app: any) => [String(app.id), app]),
    );
    const secretByEndpoint = new Map<string, WebhookSecretRow>(
      ((secretsResult.data ?? []) as WebhookSecretRow[]).map((row) => [
        row.webhook_endpoint_id,
        row,
      ]),
    );

    const rows: WebhookEndpointRow[] = (endpoints ?? []).map((endpoint: any) => {
      const app = endpoint.meta_app_id ? appById.get(String(endpoint.meta_app_id)) : undefined;
      const secret = secretByEndpoint.get(String(endpoint.id));
      return {
        id: String(endpoint.id),
        organization_id: String(endpoint.organization_id),
        meta_app_id: endpoint.meta_app_id ? String(endpoint.meta_app_id) : null,
        meta_app_name: app?.display_name ?? app?.meta_app_id ?? null,
        endpoint_type: String(endpoint.endpoint_type ?? "meta_whatsapp"),
        url: String(endpoint.url),
        status: String(endpoint.status ?? "inactive"),
        verification_status: endpoint.verification_status
          ? String(endpoint.verification_status)
          : null,
        has_verify_token: Boolean(endpoint.verify_token_credential_id && secret?.verify_token),
        verify_token_fingerprint: fingerprint(secret?.verify_token),
        has_app_secret: Boolean(endpoint.app_secret_credential_id && secret?.app_secret),
        app_secret_fingerprint: fingerprint(secret?.app_secret),
        last_event_at: endpoint.last_event_at ? String(endpoint.last_event_at) : null,
        last_success_at: endpoint.last_success_at ? String(endpoint.last_success_at) : null,
        last_failure_at: endpoint.last_failure_at ? String(endpoint.last_failure_at) : null,
      };
    });

    const { getSettings } = await import("@/lib/config.server");
    const storageSettings = await getSettings([
      "NEXTCLOUD_URL",
      "NEXTCLOUD_USER",
      "NEXTCLOUD_APP_PASSWORD",
      "NEXTCLOUD_BASE_FOLDER",
    ] as const);
    const storageEndpoint = storageSettings.NEXTCLOUD_URL ?? "";
    const storageUser = storageSettings.NEXTCLOUD_USER ?? "";
    const storagePassword = storageSettings.NEXTCLOUD_APP_PASSWORD;

    return {
      organizationId,
      endpoints: rows,
      storage: {
        configured: Boolean(storageEndpoint && storageUser && storagePassword),
        endpoint: storageEndpoint,
        folder: storageSettings.NEXTCLOUD_BASE_FOLDER ?? "AzWA/media",
        user: storageUser,
        endpointReachable: null,
      },
    } satisfies WebhookAdminContext;
  });

export const upsertWebhookEndpoint = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(
    (input: {
      endpointId: string | null;
      metaAppId: string;
      url: string;
      endpointType: string;
      verifyToken: string | null;
      appSecret: string | null;
      status: "active" | "inactive";
    }) => input,
  )
  .handler(async ({ data, context }) => {
    const organizationId = await requireOrganization(
      context as unknown as ServerContext,
      "webhooks.manage",
    );
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;

    const { data: app, error: appError } = await db
      .from("meta_apps")
      .select("id")
      .eq("id", data.metaAppId)
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (appError || !app) throw new Error("Meta App not found or not accessible");

    let current: any = null;
    if (data.endpointId) current = await loadEndpointForOrg(data.endpointId, organizationId);

    let verifyCredentialId = current?.verify_token_credential_id ?? null;
    let appSecretCredentialId = current?.app_secret_credential_id ?? null;

    if (data.verifyToken?.trim()) {
      verifyCredentialId = await storeCredential({
        organizationId,
        metaAppId: data.metaAppId,
        type: "verify_token",
        name: "Meta Webhook Verify Token",
        secret: data.verifyToken.trim(),
      });
    }
    if (data.appSecret?.trim()) {
      appSecretCredentialId = await storeCredential({
        organizationId,
        metaAppId: data.metaAppId,
        type: "app_secret",
        name: "Meta App Secret",
        secret: data.appSecret.trim(),
      });
    }
    if (!verifyCredentialId) throw new Error("Verify token is required");
    if (!appSecretCredentialId) throw new Error("App secret is required");

    const values = {
      organization_id: organizationId,
      meta_app_id: data.metaAppId,
      endpoint_type: data.endpointType,
      url: data.url.trim(),
      status: data.status,
      verify_token_credential_id: verifyCredentialId,
      app_secret_credential_id: appSecretCredentialId,
      updated_at: new Date().toISOString(),
    };

    if (current) {
      const { error } = await db.from("webhook_endpoints").update(values).eq("id", current.id);
      if (error) throw new Error(error.message);
    } else {
      const { error } = await db.from("webhook_endpoints").insert(values);
      if (error) throw new Error(error.message);
    }

    return { ok: true as const };
  });

export const setWebhookEndpointStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { endpointId: string; status: "active" | "inactive" }) => input)
  .handler(async ({ data, context }) => {
    const organizationId = await requireOrganization(
      context as unknown as ServerContext,
      "webhooks.manage",
    );
    await loadEndpointForOrg(data.endpointId, organizationId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await (supabaseAdmin as any)
      .from("webhook_endpoints")
      .update({ status: data.status, updated_at: new Date().toISOString() })
      .eq("id", data.endpointId)
      .eq("organization_id", organizationId);
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

export const deleteWebhookEndpoint = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { endpointId: string }) => input)
  .handler(async ({ data, context }) => {
    const organizationId = await requireOrganization(
      context as unknown as ServerContext,
      "webhooks.manage",
    );
    const endpoint = await loadEndpointForOrg(data.endpointId, organizationId);
    const credentialIds = [
      endpoint.verify_token_credential_id,
      endpoint.app_secret_credential_id,
    ].filter(Boolean);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const db = supabaseAdmin as any;
    const { error } = await db
      .from("webhook_endpoints")
      .delete()
      .eq("id", data.endpointId)
      .eq("organization_id", organizationId);
    if (error) throw new Error(error.message);
    if (credentialIds.length) {
      const { error: credentialError } = await db
        .from("meta_credentials")
        .update({ status: "inactive", updated_at: new Date().toISOString() })
        .in("id", credentialIds);
      if (credentialError) throw new Error(credentialError.message);
    }
    return { ok: true as const };
  });

export const testWebhookChallenge = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { endpointId: string }) => input)
  .handler(async ({ data, context }) => {
    const organizationId = await requireOrganization(
      context as unknown as ServerContext,
      "webhooks.manage",
    );
    const endpoint = await loadEndpointForOrg(data.endpointId, organizationId);
    const { META_WEBHOOK_CALLBACK_URL } = await import("./public-config");
    if (endpoint.url !== META_WEBHOOK_CALLBACK_URL) {
      throw new Error("Only the canonical AZ-WA Meta callback can be tested");
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: secrets, error: secretError } = await supabaseAdmin.rpc(
      "backend_list_webhook_secrets",
    );
    if (secretError) throw new Error(secretError.message);
    const secret = ((secrets ?? []) as WebhookSecretRow[]).find(
      (row) => row.webhook_endpoint_id === data.endpointId,
    );
    if (!secret?.verify_token) throw new Error("Verify token is not configured");
    const challenge = randomUUID();

    const target = new URL(META_WEBHOOK_CALLBACK_URL);
    if (target.protocol !== "https:") {
      throw new Error("Webhook endpoint must use secure HTTPS protocol");
    }

    // التحقق من أن الوجهة خارجية عامة وليست شبكة داخلية (SSRF Protection)
    const hostname = target.hostname.toLowerCase();
    const isPrivateOrLocal =
      hostname === "localhost" ||
      hostname.endsWith(".local") ||
      hostname.endsWith(".internal") ||
      /^127\./.test(hostname) ||
      /^10\./.test(hostname) ||
      /^192\.168\./.test(hostname) ||
      /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(hostname);

    if (isPrivateOrLocal) {
      throw new Error("Requests to internal or private IP ranges are strictly blocked.");
    }

    target.searchParams.set("hub.mode", "subscribe");
    target.searchParams.set("hub.verify_token", secret.verify_token);
    target.searchParams.set("hub.challenge", challenge);

    let ok = false;
    let detail = "";
    try {
      const response = await fetch(target, {
        signal: AbortSignal.timeout(10_000),
        redirect: "error", // منع التحويل التلقائي لتفادي تجاوز الفحص
      });
      const body = (await response.text()).trim();
      ok = response.ok && body === challenge;
      detail = ok
        ? `HTTP ${response.status} · challenge matched`
        : `HTTP ${response.status} · challenge ${body === challenge ? "matched" : "mismatch"}`;
    } catch {
      detail = "Webhook challenge failed";
    }

    const now = new Date().toISOString();
    await (supabaseAdmin as any)
      .from("webhook_endpoints")
      .update({
        verification_status: ok ? "verified" : "failed",
        ...(ok ? { last_success_at: now } : { last_failure_at: now }),
        updated_at: now,
      })
      .eq("id", data.endpointId)
      .eq("organization_id", organizationId);

    return { ok, detail };
  });

export const reconcileMetaWebhook = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: Record<string, never>) => input)
  .handler(async ({ context }) => {
    const organizationId = await requireOrganization(
      context as unknown as ServerContext,
      "webhooks.manage",
    );
    const { reconcileMetaAppWebhook } = await import("./app-webhook.server");
    return reconcileMetaAppWebhook(organizationId);
  });

export const testStorageConnectivity = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: Record<string, never>) => input)
  .handler(async ({ context }) => {
    await requireOrganization(context as unknown as ServerContext, "webhooks.read");
    const { checkNextcloudConnection } = await import("@/lib/storage/nextcloud.server");
    return checkNextcloudConnection();
  });

export type OutgoingWebhook = {
  id: string; name: string; target_url: string; events: string[]; is_enabled: boolean;
};
export type OutgoingDelivery = {
  id: string; outgoing_webhook_id: string; event_type: string; status: string;
  attempt: number; http_status: number | null; created_at: string; delivered_at: string | null;
};

export const OUTGOING_EVENT_TYPES = [
  "messages", "message_template_status_update", "message_template_quality_update",
  "message_template_category_update", "account_update", "account_alerts",
  "account_review_update", "business_capability_update", "phone_number_quality_update",
  "phone_number_name_update", "security", "flows",
] as const;

export const loadOutgoingWebhookHub = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: Record<string, never>) => input)
  .handler(async ({ context }) => {
    const org = await requireOrganization(context as unknown as ServerContext, "webhooks.read");
    const { supabaseRuntimeAdmin: db } = await import("@/integrations/supabase/client.server");
    const [endpoints, deliveries] = await Promise.all([
      db.from("outgoing_webhooks").select("id,name,target_url,events,is_enabled")
        .eq("organization_id", org).order("created_at", { ascending: false }),
      db.from("outgoing_webhook_deliveries")
        .select("id,outgoing_webhook_id,event_type,status,attempt,http_status,created_at,delivered_at")
        .eq("organization_id", org).order("created_at", { ascending: false }).limit(100),
    ]);
    if (endpoints.error || deliveries.error) throw new Error("Unable to load webhook center");
    const permission = await (context as unknown as ServerContext).supabase.rpc(
      "azwa_has_org_permission", { p_org_id: org, p_permission: "webhooks.manage" });
    return { endpoints: (endpoints.data ?? []) as OutgoingWebhook[],
      deliveries: (deliveries.data ?? []) as OutgoingDelivery[], canManage: !permission.error && permission.data === true };
  });

export const createOutgoingWebhook = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { name: string; url: string; events: string[]; secret: string }) => {
    if (!input || typeof input.name !== "string" || !input.name.trim() || input.name.length > 120 ||
        typeof input.url !== "string" || input.url.length > 2048 ||
        typeof input.secret !== "string" || input.secret.length < 32 || input.secret.length > 256 ||
        !Array.isArray(input.events) || !input.events.length ||
        !input.events.every((event) => (OUTGOING_EVENT_TYPES as readonly string[]).includes(event))) {
      throw new Error("Invalid subscription: name, HTTPS URL, events and signing secret required");
    }
    return { name: input.name.trim(), url: input.url.trim(), events: [...new Set(input.events)], secret: input.secret };
  })
  .handler(async ({ context, data }) => {
    const org = await requireOrganization(context as unknown as ServerContext, "webhooks.manage");
    const { resolveWebhookTarget } = await import("@/lib/webhooks/outgoing-transport.server");
    const { supabaseRuntimeAdmin: db } = await import("@/integrations/supabase/client.server");
    const { url } = await resolveWebhookTarget(data.url);
    const id = randomUUID();
    const key = "OUTBOUND_WEBHOOK_" + id.replace(/-/g, "").toUpperCase();
    const { error: secretError } = await db.rpc("backend_set_runtime_setting", {
      p_key: key, p_value: data.secret, p_is_secret: true,
      p_description: "Outgoing webhook signing secret", p_organization_id: org,
    });
    if (secretError) throw new Error("Unable to store signing credential");
    const { data: setting, error: settingError } = await db.from("system_settings").select("value")
      .eq("organization_id", org).eq("key", "config." + key).single();
    const reference = setting?.value?.secret_reference;
    if (settingError || typeof reference !== "string" || !reference.startsWith("vault:")) {
      throw new Error("Signing credential not available");
    }
    const { error } = await db.from("outgoing_webhooks").insert({
      id, organization_id: org, name: data.name, target_url: url.toString(),
      events: data.events, secret_reference: reference, is_enabled: false,
    });
    if (error) throw new Error("Unable to save subscription");
    return { ok: true as const };
  });

export const manageOutgoingWebhook = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { id: string; action: "enable" | "disable" | "test" }) => {
    if (!input || typeof input.id !== "string" || !/^[0-9a-f-]{36}$/i.test(input.id) ||
        !["enable", "disable", "test"].includes(input.action)) throw new Error("Invalid webhook action");
    return input;
  })
  .handler(async ({ context, data }) => {
    const org = await requireOrganization(context as unknown as ServerContext, "webhooks.manage");
    const { supabaseRuntimeAdmin: db } = await import("@/integrations/supabase/client.server");
    const { data: endpoint, error } = await db.from("outgoing_webhooks")
      .select("id,is_enabled,target_url,secret_reference").eq("id", data.id).eq("organization_id", org).maybeSingle();
    if (error || !endpoint) throw new Error("Subscription not found");
    if (data.action === "test") {
      if (!endpoint.is_enabled) throw new Error("Enable the subscription before testing");
      const { enqueueWebhook } = await import("@/lib/webhooks/outgoing-worker.server");
      await enqueueWebhook({ organizationId: org, endpointId: endpoint.id,
        eventType: "webhook.test", data: { test: true } });
    } else {
      if (data.action === "enable") {
        if (!endpoint.secret_reference) throw new Error("Signing credential required");
        const { resolveWebhookTarget } = await import("@/lib/webhooks/outgoing-transport.server");
        await resolveWebhookTarget(endpoint.target_url);
      }
      const { error: updateError } = await db.from("outgoing_webhooks")
        .update({ is_enabled: data.action === "enable", updated_at: new Date().toISOString() })
        .eq("id", data.id).eq("organization_id", org);
      if (updateError) throw new Error("Unable to update subscription");
    }
    return { ok: true as const };
  });

export const loadNextcloudNotificationStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: Record<string, never>) => input)
  .handler(async ({ context }) => {
    const org = await requireOrganization(context as unknown as ServerContext, "webhooks.read");
    const { readNextcloudNotifyStatus } = await import("@/lib/webhooks/nextcloud-notify.server");
    const status = await readNextcloudNotifyStatus(org);
    const permission = await (context as unknown as ServerContext).supabase.rpc(
      "azwa_has_org_permission", { p_org_id: org, p_permission: "webhooks.manage" },
    );
    return { ...status, canManage: !permission.error && permission.data === true };
  });

export const toggleNextcloudNotifications = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: { enabled: boolean }) => {
    if (!input || typeof input.enabled !== "boolean") throw new Error("Invalid notification status");
    return input;
  })
  .handler(async ({ data, context }) => {
    const org = await requireOrganization(context as unknown as ServerContext, "webhooks.manage");
    const { setNextcloudNotifyEnabled } = await import("@/lib/webhooks/nextcloud-notify.server");
    await setNextcloudNotifyEnabled(org, data.enabled);
    return { ok: true as const };
  });
