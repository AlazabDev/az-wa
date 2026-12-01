import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { getMetaApiVersion, requireMetaAccessToken } from "../_shared/meta-env.ts";
import { getAuthenticatedUser } from "../_shared/access-control.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const user = await getAuthenticatedUser(req);
    if (!user) return json({ error: "Unauthorized" }, 401);

    const body = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return json({ error: "Invalid request body" }, 400);
    }
    const { tenant_id, phone_number_id } = body;
    if (
      typeof tenant_id !== "string" ||
      !tenant_id.trim() ||
      typeof phone_number_id !== "string" ||
      !/^\d{6,32}$/.test(phone_number_id)
    ) {
      return json({ error: "tenant_id and phone_number_id are required" }, 400);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceKey) return json({ error: "Service configuration unavailable" }, 503);
    const serviceClient = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: membership, error: membershipError } = await serviceClient
      .from("tenant_members")
      .select("role")
      .eq("tenant_id", tenant_id)
      .eq("user_id", user.userId)
      .maybeSingle();
    if (membershipError) return json({ error: "Unable to verify tenant access" }, 500);
    if (!membership) return json({ error: "Forbidden" }, 403);

    const { data: registeredNumber, error: numberError } = await serviceClient
      .from("wa_numbers")
      .select("phone_number_id")
      .eq("tenant_id", tenant_id)
      .eq("phone_number_id", phone_number_id)
      .maybeSingle();
    if (numberError) return json({ error: "Unable to verify WhatsApp number" }, 500);
    if (!registeredNumber) return json({ error: "WhatsApp number not found in this tenant" }, 404);

    const waAccessToken = requireMetaAccessToken();
    const apiVersion = getMetaApiVersion();

    // Call WhatsApp API to get phone number details
    const res = await fetch(
      `https://graph.facebook.com/${apiVersion}/${registeredNumber.phone_number_id}?fields=display_phone_number,verified_name,quality_rating,platform_type,status,throughput`,
      {
        headers: { Authorization: `Bearer ${waAccessToken}` },
      },
    );

    const data = await res.json();

    if (!res.ok) {
      // Return 200 with error details so the client can handle it gracefully
      return json({
        success: false,
        error: data.error?.message || "WhatsApp API error",
        code: data.error?.code,
        details: data.error,
      });
    }

    return json({ success: true, data });
  } catch (err: any) {
    console.error("diagnose_number error:", err);
    return json({ success: false, error: err.message }, 200);
  }
});
