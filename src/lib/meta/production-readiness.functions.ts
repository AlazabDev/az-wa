import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { MetaProductionReadiness } from "./production-readiness.types";

export const getMetaProductionReadiness = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: Record<string, never>) => input)
  .handler(async ({ context }): Promise<MetaProductionReadiness> => {
    const { data: membership, error: membershipError } = await (await import("@/integrations/supabase/client.server")).supabaseRuntimeAdmin
      .from("organization_members")
      .select("organization_id")
      .eq("user_id", context.userId)
      .eq("status", "active")
      .limit(1)
      .maybeSingle();
    if (membershipError || !membership) throw new Error("No active organization membership");

    const { data: allowed, error: permissionError } = await context.supabase.rpc(
      "azwa_has_org_permission",
      { p_org_id: membership.organization_id, p_permission: "health.read" },
    );
    if (permissionError || !allowed) throw new Error("Forbidden");

    const { buildMetaProductionReadiness } = await import("./production-readiness.server");
    return buildMetaProductionReadiness(membership.organization_id);
  });
