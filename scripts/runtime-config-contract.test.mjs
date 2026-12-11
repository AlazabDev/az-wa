import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { test } from "node:test";
import ts from "typescript";

// Runtime configuration lives in Supabase. The local environment may only supply the
// credentials needed to reach Supabase itself (plus the browser-side locale flag).
const ENV_ALLOWED = new Set([
  "src/integrations/supabase/client.server.ts",
  "src/integrations/supabase/auth-middleware.ts",
  "src/lib/i18n/translate.ts",
]);

test("active application code reads process.env only in the Supabase bootstrap files", () => {
  // Use the same roots and transitive imports as TypeScript. Staged Next.js
  // modules are outside the runtime unless an active entry point imports them.
  const root = resolve(import.meta.dirname, "..");
  const configPath = resolve(root, "tsconfig.json");
  const configFile = ts.readConfigFile(configPath, ts.sys.readFile);
  assert.equal(configFile.error, undefined);
  const config = ts.parseJsonConfigFileContent(configFile.config, ts.sys, root, undefined, configPath);
  assert.deepEqual(config.errors, []);
  const program = ts.createProgram(config.fileNames, config.options);
  const sources = program.getSourceFiles().flatMap((file) => {
    const path = relative(root, file.fileName).replaceAll("\\", "/");
    return path.startsWith("src/") && !file.isDeclarationFile ? [{ path, text: file.text }] : [];
  });
  assert.ok(sources.some(({ path }) => path === "src/lib/config.server.ts"));
  const offenders = sources
    .filter(({ path, text }) => !ENV_ALLOWED.has(path) && /process\.env|Reflect\.get\(process/.test(text))
    .map(({ path }) => path);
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
