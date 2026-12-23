import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const read = (p) => readFileSync(resolve(root, p), "utf8");

test("browser Supabase client is env-only", () => {
  const s = read("src/integrations/supabase/client.ts");
  assert.match(s, /VITE_SUPABASE_URL/);
  assert.match(s, /VITE_SUPABASE_PUBLISHABLE_KEY/);
  assert.doesNotMatch(s, /https:\/\/[a-z0-9]+\.supabase\.co/i);
});

test("production auth has no preview bypass", () => {
  const s = read("src/routes/_authenticated/route.tsx");
  assert.match(s, /supabase\.auth\.getUser/);
  assert.match(s, /getAuthenticatedOrganizationScopes/);
  assert.doesNotMatch(s, /preview|azwa_preview_session/i);
});

test("root does not forward errors to preview/editor telemetry", () => {
  const s = read("src/routes/__root.tsx");
  assert.doesNotMatch(s, /reportLovableError|gpteng|gptengineer|__lovable/i);
});

test("Meta webhook signature is fail-closed", () => {
  const s = read("src/routes/api/public/webhooks/meta/whatsapp.ts");
  assert.match(s, /!endpoint\s*\|\|\s*!signatureValid/);
  assert.match(s, /status:\s*401/);
});

test("legacy route source is isolated", () => {
  const names = readdirSync(resolve(root, "src/routes"));
  assert.equal(
    names.some((name) => name.startsWith("legacy")),
    false,
  );
});

test("file manager separates read and management permissions", () => {
  const s = read("src/lib/storage/files.functions.ts");
  assert.match(s, /media\.read/);
  assert.match(s, /media\.manage/);
  assert.match(s, /MEDIA_MANAGE_PERMISSION/);
  assert.ok(
    existsSync(resolve(root, "supabase/migrations/20260906000100_media_manage_permission.sql")),
  );
});

test("production deploy is deterministic and external-secret based", () => {
  const s = read("deploy/ecosystem.config.cjs");
  assert.match(s, /--env-file=\/etc\/az-wa\/az-wa\.env/);
  assert.match(s, /NODE_ENV:\s*"production"/);
  const rootConfig = read("ecosystem.config.cjs");
  assert.match(rootConfig, /require\("\.\/deploy\/ecosystem\.config\.cjs"\)/, "root PM2 config must delegate to deploy/");
});

test("no environment file is tracked by Git", async () => {
  const { execFileSync } = await import("node:child_process");
  const tracked = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" })
    .split("\n")
    .filter((f) => /(^|\/)(\.env(\..+)?|[^/]+\.env)$/.test(f) && !/\.example$/.test(f));
  assert.deepEqual(tracked, [], `Tracked env files: ${tracked.join(", ")}`);
});

test("legacy Supabase webhook/send functions are never deployed by scripts", () => {
  const legacy = ["wa-webhook", "wa_webhook_inbound", "whatsapp-webhook", "whatsapp_webhook", "wa-send", "whatsapp-send"];
  for (const script of ["deploy/deploy.sh", "az.sh"]) {
    if (!existsSync(resolve(root, script))) continue;
    const s = read(script);
    for (const fn of legacy) {
      assert.doesNotMatch(s, new RegExp(`functions deploy[^\\n]*\\b${fn}\\b`), `${script} deploys legacy ${fn}`);
    }
  }
  const legacyDeploy = read("scripts/deploy-production.sh");
  assert.match(legacyDeploy, /DEPRECATED/, "scripts/deploy-production.sh must stay disabled");
});

test("migration inventory is forward-only with unique timestamp prefixes", () => {
  const names = readdirSync(resolve(root, "supabase/migrations"))
    .filter((n) => n.endsWith(".sql"))
    .sort();
  assert.ok(names.length >= 7, "Expected at least the seven core migrations");
  const required = [
    "20260904000100_azwa_core_identity_meta.sql",
    "20260904000200_azwa_security_fk_indexes.sql",
    "20260904000300_azwa_meta_inventory_seed.sql",
    "20260904000400_azwa_complete_messaging_runtime.sql",
    "20260906000100_media_manage_permission.sql",
    "20260906000200_automation_rule_management.sql",
    "20260922000100_webhook_audit_and_minio_config.sql",
  ];
  for (const name of required) assert.ok(names.includes(name), `Missing required migration: ${name}`);
  const stamps = names.map(name => {
    assert.match(name, /^(?:\d{3}|\d{14})_[A-Za-z0-9_-]+\.sql$/, `Malformed migration: ${name}`);
    assert.ok(readFileSync(resolve(root, "supabase/migrations", name), "utf8").trim().length > 0, `Empty migration: ${name}`);
    return name.split("_")[0];
  });
  assert.equal(new Set(stamps).size, stamps.length, "Duplicate migration timestamp detected");
});

test("runtime secret files are not tracked in git", () => {
  const gitignore = read(".gitignore");
  assert.match(gitignore, /\.env/);
});
