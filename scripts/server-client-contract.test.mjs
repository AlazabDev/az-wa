import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

// The clean backend denies anon/authenticated on every table (RLS deny-all, no grants).
// A server function that reads a table through the signed-in user's client therefore
// always gets "no rows"/permission denied — e.g. "No active organization membership"
// even for an owner. Tables must be read with the server client after an RPC permission
// check; the user's client may only call RPCs (azwa_has_org_permission, azwa_can_send_number).
function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

test("server functions never read tables through the user-scoped client", () => {
  const offenders = [];
  for (const file of walk("src/lib").filter((f) => f.endsWith(".ts") && !f.includes(".test."))) {
    const source = readFileSync(file, "utf8");
    if (/context\.supabase\s*\.from\(/.test(source)) offenders.push(file);
  }
  assert.deepEqual(offenders, [], `use supabaseRuntimeAdmin after an RPC permission check: ${offenders.join(", ")}`);
});
