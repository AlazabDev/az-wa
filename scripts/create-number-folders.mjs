#!/usr/bin/env node
/**
 * Creates one Nextcloud folder per WhatsApp number:  <NEXTCLOUD_BASE_FOLDER>/<digits-of-number>/
 * Idempotent (existing folders are fine). Folders are also created automatically the first time
 * a number receives media; this script just pre-creates them for every number you already have.
 *
 *   set -a; source /etc/az-wa/az-wa.env; set +a      # only the Supabase variables are needed
 *   node scripts/create-number-folders.mjs            # dry run
 *   node scripts/create-number-folders.mjs --apply
 */
import { getRuntimeSettings, rest, supabaseConfigFromEnv } from "./lib/supabase-rest.mjs";
import { numberFolderName, UNASSIGNED_FOLDER } from "../src/lib/storage/number-folder.ts"; // Node 24 strips types natively

const APPLY = process.argv.includes("--apply");
const SUPABASE = supabaseConfigFromEnv();
const settings = await getRuntimeSettings(SUPABASE, ["NEXTCLOUD_URL", "NEXTCLOUD_USER", "NEXTCLOUD_APP_PASSWORD", "NEXTCLOUD_BASE_FOLDER"]);
for (const name of ["NEXTCLOUD_URL", "NEXTCLOUD_USER", "NEXTCLOUD_APP_PASSWORD"]) {
  if (!settings[name]) {
    console.error(`Missing setting ${name} in Supabase (see docs/RUNTIME_SETTINGS.md)`);
    process.exit(78);
  }
}
const url = new URL(settings.NEXTCLOUD_URL);
// https only; plain http is tolerated solely for loopback (credentials never leave the machine).
if (url.protocol !== "https:" && !["127.0.0.1", "localhost"].includes(url.hostname)) {
  console.error("NEXTCLOUD_URL must use https");
  process.exit(78);
}
const baseFolder = (settings.NEXTCLOUD_BASE_FOLDER || "AzWA/media").split("/").filter(Boolean);
const davRoot = `${url.origin}${url.pathname.replace(/\/+$/, "")}/remote.php/dav/files/${encodeURIComponent(settings.NEXTCLOUD_USER)}`;
const authorization = `Basic ${Buffer.from(`${settings.NEXTCLOUD_USER}:${settings.NEXTCLOUD_APP_PASSWORD}`).toString("base64")}`;
const davUrl = (segments) => [davRoot, ...segments.map((s) => encodeURIComponent(s))].join("/");

async function mkcol(segments) {
  const response = await fetch(davUrl(segments), { method: "MKCOL", headers: { Authorization: authorization }, signal: AbortSignal.timeout(20_000) });
  if (response.status === 201) return "created";
  if (response.status === 405) return "exists";
  throw new Error(`MKCOL /${segments.join("/")} failed (HTTP ${response.status})`);
}

const numbers = await (await rest(SUPABASE, "whatsapp_numbers?select=id,display_phone_number&order=display_phone_number.asc")).json();
const folders = [...new Map(numbers.map((n) => [numberFolderName(n.display_phone_number), n.display_phone_number])).entries()];
folders.push([UNASSIGNED_FOLDER, "media not tied to a number"]);

console.log(`Mode: ${APPLY ? "APPLY" : "DRY RUN (no changes)"} · base: /${baseFolder.join("/")} · ${numbers.length} number(s)\n`);
let failed = 0;
if (APPLY) {
  try {
    for (let depth = 1; depth <= baseFolder.length; depth += 1) await mkcol(baseFolder.slice(0, depth));
  } catch (error) {
    console.error(`Cannot prepare the base folder: ${error.message}`);
    process.exit(1);
  }
}
for (const [folder, label] of folders) {
  if (!APPLY) {
    console.log(`  would create  ${folder.padEnd(16)} (${label})`);
    continue;
  }
  try {
    console.log(`  ${(await mkcol([...baseFolder, folder])).padEnd(12)}  ${folder.padEnd(16)} (${label})`);
  } catch (error) {
    failed += 1;
    console.log(`  FAILED        ${folder.padEnd(16)} ${error.message}`);
  }
}
console.log(APPLY ? `\nDone: ${folders.length - failed} ok, ${failed} failed.` : "\nNothing was changed. Re-run with --apply.");
process.exit(failed ? 1 : 0);
