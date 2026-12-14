import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

// Runtime configuration lives in Supabase. The local environment may only supply the
// credentials needed to reach Supabase itself (plus the browser-side locale flag).
const ENV_ALLOWED = new Set([
  "src/integrations/supabase/client.server.ts",
  "src/integrations/supabase/auth-middleware.ts",
  "src/lib/i18n/translate.ts",
]);

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const sources = walk("src").filter((f) => /\.(ts|tsx)$/.test(f) && !f.includes(".test.") && !f.endsWith(".gen.ts"));

test("application code reads process.env only in the Supabase bootstrap files", () => {
  const offenders = sources.filter(
    (f) => !ENV_ALLOWED.has(f) && /process\.env|Reflect\.get\(process/.test(readFileSync(f, "utf8")),
  );
  assert.deepEqual(offenders, [], `read this value from Supabase via @/lib/config.server instead: ${offenders.join(", ")}`);
});

test("the bootstrap files only read Supabase connection variables", () => {
  for (const file of ["src/integrations/supabase/client.server.ts", "src/integrations/supabase/auth-middleware.ts"]) {
    const names = [...readFileSync(file, "utf8").matchAll(/process\.env\[\s*"([A-Z0-9_]+)"\s*\]/g)].map((m) => m[1]);
    for (const name of names) assert.match(name, /^SUPABASE_/, `${file} reads ${name}`);
  }
});

test("settings are read from Supabase and Meta tokens have no environment fallback", () => {
  assert.match(readFileSync("src/lib/config.server.ts", "utf8"), /backend_get_runtime_settings/);
  const graph = readFileSync("src/lib/meta/graph.server.ts", "utf8");
  assert.doesNotMatch(graph, /META_SYSTEM_USER_TOKEN/);
  assert.match(graph, /backend_resolve_meta_token/);
});

test("deployment requires only Supabase variables locally and verifies runtime settings remotely", () => {
  const deploy = readFileSync("deploy/deploy.sh", "utf8");
  const required = /required=\(([^)]*)\)/.exec(deploy)?.[1].split(/\s+/).filter(Boolean) ?? [];
  assert.ok(required.length > 0);
  for (const name of required) assert.match(name, /SUPABASE/, `${name} should not be a local requirement`);
  assert.match(deploy, /check-runtime-settings\.mjs/);
});
