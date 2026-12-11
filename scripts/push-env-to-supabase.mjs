#!/usr/bin/env node
/**
 * One-time move of runtime configuration from the local env file into Supabase
 * (plain values -> system_settings, secrets -> Vault). Values are NEVER printed.
 *
 *   set -a; source /etc/az-wa/az-wa.env; set +a
 *   node scripts/push-env-to-supabase.mjs                         # dry run
 *   node scripts/push-env-to-supabase.mjs --apply
 *   node scripts/push-env-to-supabase.mjs --apply --file /path/to/other.env
 *
 * Afterwards only SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_PUBLISHABLE_KEY (and the
 * VITE_* copies) are needed locally; see docs/RUNTIME_SETTINGS.md.
 */
import { readFileSync } from "node:fs";
import { rpc, supabaseConfigFromEnv } from "./lib/supabase-rest.mjs";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const fileIndex = args.indexOf("--file");
const FILE = fileIndex >= 0 ? args[fileIndex + 1] : "/etc/az-wa/az-wa.env";

const SECRET = new Set(["NEXTCLOUD_APP_PASSWORD", "AZWA_CRON_SECRET", "AZWA_CRON_SECRET_PREVIOUS", "LOVABLE_API_KEY"]);
const PLAIN = new Set([
  "NEXTCLOUD_URL", "NEXTCLOUD_USER", "NEXTCLOUD_BASE_FOLDER",
  "META_GRAPH_VERSION", "META_WEBHOOK_PUBLIC_URL", "PUBLIC_APP_URL", "LOCAL_STORAGE_DIR",
]);
// Meta credentials are managed in Vault through the app's "Meta App" page and are no longer read from env.
const META_VAULT_MANAGED = new Set(["META_SYSTEM_USER_TOKEN", "META_APP_ID", "META_APP_SECRET", "META_WEBHOOK_VERIFY_TOKEN"]);
const BOOTSTRAP = /^(SUPABASE_|VITE_|NODE_ENV$|HOST$|PORT$|NITRO_)/;

function parseEnv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[match[1]] = value;
  }
  return out;
}

const env = parseEnv(readFileSync(FILE, "utf8"));
const config = supabaseConfigFromEnv();
console.log(`Source: ${FILE} · Mode: ${APPLY ? "APPLY" : "DRY RUN (no changes)"}\n`);

let pushed = 0;
let failed = 0;
for (const [key, value] of Object.entries(env)) {
  const kind = SECRET.has(key) ? "secret" : PLAIN.has(key) ? "plain" : null;
  if (!kind) {
    const note = BOOTSTRAP.test(key)
      ? "kept locally (needed to reach Supabase)"
      : META_VAULT_MANAGED.has(key)
        ? "not read any more — managed in Vault via the Meta App page"
        : "ignored (unknown key)";
    console.log(`  skip    ${key.padEnd(28)} ${note}`);
    continue;
  }
  if (!value) {
    console.log(`  skip    ${key.padEnd(28)} empty value`);
    continue;
  }
  if (!APPLY) {
    console.log(`  would   ${key.padEnd(28)} -> ${kind === "secret" ? "Vault (encrypted)" : "system_settings"}`);
    continue;
  }
  try {
    await rpc(config, "backend_set_runtime_setting", {
      p_key: key,
      p_value: value,
      p_is_secret: kind === "secret",
      p_description: "Imported from local env file",
    });
    pushed += 1;
    console.log(`  stored  ${key.padEnd(28)} -> ${kind === "secret" ? "Vault (encrypted)" : "system_settings"}`);
  } catch (error) {
    failed += 1;
    console.log(`  FAILED  ${key.padEnd(28)} ${error.message}`);
  }
}

console.log(`\n${APPLY ? `Stored ${pushed} setting(s), ${failed} failed.` : "Nothing was changed. Re-run with --apply."}`);
process.exit(failed ? 1 : 0);
