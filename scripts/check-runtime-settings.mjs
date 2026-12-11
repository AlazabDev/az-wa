#!/usr/bin/env node
/**
 * Pre-deploy gate: the settings the app cannot run without must exist in Supabase.
 * Prints names only — never values.
 */
import { rpc, supabaseConfigFromEnv } from "./lib/supabase-rest.mjs";

const REQUIRED = ["AZWA_CRON_SECRET", "NEXTCLOUD_URL", "NEXTCLOUD_USER", "NEXTCLOUD_APP_PASSWORD"];

const config = supabaseConfigFromEnv();
let present;
try {
  const rows = (await rpc(config, "backend_runtime_setting_status", {})) ?? [];
  present = new Set(rows.map((row) => row.key));
} catch (error) {
  console.error(`Cannot read runtime settings from Supabase: ${error.message}`);
  process.exit(78);
}

const missing = REQUIRED.filter((key) => !present.has(key));
if (missing.length > 0) {
  console.error("Missing runtime settings in Supabase:");
  for (const key of missing) console.error(` - ${key}`);
  console.error("Load them with: node scripts/push-env-to-supabase.mjs --apply   (see docs/RUNTIME_SETTINGS.md)");
  process.exit(78);
}
console.log(`Runtime settings OK (${REQUIRED.length} required present, ${present.size} total in Supabase).`);
