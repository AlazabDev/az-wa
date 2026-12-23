import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");

describe("production security regression guards", () => {
  it("keeps Meta webhook fail-closed", () => {
    const source = read("supabase/functions/wa-webhook/index.ts");
    expect(source).toContain("if (!APP_SECRET || !signature?.startsWith");
    expect(source).not.toContain("if (!APP_SECRET || !signature) return true");
  });

  // Neither the FINANCE_ALLOW_AI_FALLBACK flag nor the tenant-scoped
  // security migration exist in this repo yet; kept visible as todos.
  it.todo("keeps finance fallback disabled by default (FINANCE_ALLOW_AI_FALLBACK in _shared/foundry.ts)");

  it("uses tenant-scoped finance claims", () => {
    const worker = read("supabase/functions/finance-worker/index.ts");
    expect(worker).toContain("claim_finance_documents_scoped");
    expect(worker).toContain("_tenant_id: tenantId");
  });

  it.todo("replaces legacy get_user_role policies with is_tenant_member/has_tenant_role in a migration");
});
