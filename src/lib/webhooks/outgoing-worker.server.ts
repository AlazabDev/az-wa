import { supabaseAdmin, supabaseRuntimeAdmin as db } from "@/integrations/supabase/client.server";
import { sendSignedWebhook } from "./outgoing-transport.server";

const QUEUE = "webhook-delivery";
type JobPayload = {
  endpoint_id: string; event_type: string; event_id?: string; data?: unknown;
};
type Job = { id: string; organization_id: string; attempt: number; payload: JobPayload };

function parseJobPayload(value: unknown): JobPayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid outgoing webhook job payload");
  }
  const record = value as Record<string, unknown>;
  const endpointId = record["endpoint_id"];
  const eventType = record["event_type"];
  const eventId = record["event_id"];
  if (typeof endpointId !== "string" || !endpointId ||
      typeof eventType !== "string" || !eventType ||
      (eventId !== undefined && (typeof eventId !== "string" || !eventId))) {
    throw new Error("Invalid outgoing webhook job payload");
  }
  return {
    endpoint_id: endpointId, event_type: eventType,
    ...(typeof eventId === "string" ? { event_id: eventId } : {}),
    data: record["data"],
  };
}

export async function enqueueWebhook(input: {
  organizationId: string; endpointId: string; eventType: string; eventId?: string; data?: unknown;
}) {
  const { error } = await db.from("jobs").insert({
    organization_id: input.organizationId, queue_name: QUEUE, job_type: QUEUE,
    deduplication_key: input.eventId ? input.eventId + ":" + input.endpointId : null,
    payload: { endpoint_id: input.endpointId, event_type: input.eventType,
      event_id: input.eventId, data: input.data },
  });
  if (error && error.code !== "23505") throw new Error("Unable to queue outgoing webhook");
}

export async function enqueueOutgoingWebhooks(eventId: string, organizationId: string, field: string) {
  const { data, error } = await db.from("outgoing_webhooks").select("id")
    .eq("organization_id", organizationId).eq("is_enabled", true).contains("events", [field]);
  if (error) throw new Error("Unable to resolve webhook subscriptions");
  for (const endpoint of data ?? []) {
    await enqueueWebhook({ organizationId, endpointId: endpoint.id, eventType: field, eventId });
  }
}

async function deliver(job: Job) {
  const { endpoint_id, event_type, event_id, data } = job.payload;
  const org = job.organization_id;
  const { data: previous, error: previousError } = await db.from("outgoing_webhook_deliveries")
    .select("status").eq("id", job.id).eq("organization_id", org).maybeSingle();
  if (previousError) throw new Error("Unable to check delivery");
  if (previous?.status === "delivered") return "delivered";
  const { data: endpoint, error } = await db.from("outgoing_webhooks")
    .select("id,target_url,events,is_enabled,secret_reference").eq("organization_id", org)
    .eq("id", endpoint_id).maybeSingle();
  if (error) throw new Error("Unable to load destination");
  if (!endpoint || !endpoint.is_enabled || (event_id && !endpoint.events.includes(event_type))) {
    if (previous) {
      const { error: updateError } = await db.from("outgoing_webhook_deliveries")
        .update({ status: "failed", response_excerpt: "Subscription disabled" })
        .eq("id", job.id).eq("organization_id", org);
      if (updateError) throw new Error("Unable to update delivery");
    }
    return "skipped";
  }
  let eventData: unknown = data ?? {};
  if (event_id) {
    const { data: event, error: eventError } = await db.from("webhook_events")
      .select("id,event_type,signature_valid,status,meta_waba_id,meta_phone_number_id,payload,received_at")
      .eq("id", event_id).eq("organization_id", org).maybeSingle();
    if (eventError || !event || event.status !== "processed" || event.signature_valid !== true) {
      throw new Error("Source event not verified and processed");
    }
    eventData = { id: event.id, waba_id: event.meta_waba_id,
      phone_number_id: event.meta_phone_number_id, received_at: event.received_at,
      payload: event.payload };
  }
  const payload = { id: job.id, event: event_type, organization_id: org, data: eventData };
  const { error: recordError } = await db.from("outgoing_webhook_deliveries").upsert({
    id: job.id, organization_id: org, outgoing_webhook_id: endpoint_id, event_type,
    payload, status: "sending", attempt: Math.max(1, job.attempt), http_status: null,
    response_excerpt: null,
  }, { onConflict: "id" });
  if (recordError) throw new Error("Unable to record webhook delivery");
  let status: number | null = null;
  try {
    if (!endpoint.secret_reference) throw new Error("Missing signing credential");
    const { data: secret, error: secretError } = await db.rpc("backend_decrypt_secret_reference", {
      p_secret_reference: endpoint.secret_reference,
    });
    if (secretError || typeof secret !== "string" || !secret) throw new Error("Missing signing credential");
    status = await sendSignedWebhook({ url: endpoint.target_url, secret, deliveryId: job.id,
      eventType: event_type, payload });
  } catch {
    // Do not persist potentially sensitive URL/credential or response details.
  }
  const ok = status !== null && status >= 200 && status < 300;
  const { error: updateError } = await db.from("outgoing_webhook_deliveries").update({
    status: ok ? "delivered" : "failed", http_status: status,
    response_excerpt: ok ? null : status === null ? "Transport or credential error" : "HTTP " + status,
    delivered_at: ok ? new Date().toISOString() : null,
  }).eq("id", job.id).eq("organization_id", org);
  if (updateError) throw new Error("Unable to persist delivery result");
  if (!ok) throw new Error("Webhook delivery failed");
  return "delivered";
}

export async function drainOutgoingWebhookQueue(limit = 10, workerId = "outgoing-" + crypto.randomUUID()) {
  const { data, error } = await supabaseAdmin.rpc("backend_claim_jobs", {
    p_worker_id: workerId, p_queue_names: [QUEUE], p_limit: Math.min(20, Math.max(1, Math.trunc(limit))),
  });
  if (error) throw new Error("Unable to claim outgoing webhook jobs");
  const results = [];
  for (const job of (Array.isArray(data) ? data : [])) {
    try {
      const status = await deliver({
        id: job.id, organization_id: job.organization_id, attempt: job.attempt,
        payload: parseJobPayload(job.payload),
      });
      const { error: completionError } = await supabaseAdmin.rpc("backend_complete_job", { p_job_id: job.id });
      if (completionError) throw new Error("Unable to complete delivery job");
      results.push({ id: job.id, status });
    } catch {
      const { data: state, error: failureError } = await supabaseAdmin.rpc("backend_fail_job", {
        p_job_id: job.id, p_error: "Outgoing webhook delivery failed",
        p_retry_after_seconds: Math.min(900, 15 * 2 ** Math.max(0, job.attempt - 1)),
      });
      if (failureError) throw new Error("Unable to persist delivery retry");
      results.push({ id: job.id, status: String(state) });
    }
  }
  return results;
}
