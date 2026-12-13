#!/usr/bin/env node
/**
 * One-off migration: local-disk media  ->  Nextcloud (WebDAV).
 *
 * Safety properties
 *  - DRY RUN by default. Nothing is uploaded or changed without --apply.
 *  - Local files are NEVER deleted or modified by this script.
 *  - A media row is switched to provider "nextcloud" only AFTER the uploaded copy
 *    was read back and its size (and sha256 when known) matched the local file.
 *  - Idempotent: rows already on "nextcloud" are not selected; re-run after failures.
 *
 * Usage (on the server, as the app user):
 *   set -a; source /etc/az-wa/az-wa.env; set +a
 *   node scripts/migrate-local-to-nextcloud.mjs                 # dry run
 *   node scripts/migrate-local-to-nextcloud.mjs --apply --limit 5
 *   node scripts/migrate-local-to-nextcloud.mjs --apply
 *
 * Needs only SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY locally. The Nextcloud settings
 * (NEXTCLOUD_URL, NEXTCLOUD_USER, NEXTCLOUD_APP_PASSWORD, optional NEXTCLOUD_BASE_FOLDER and
 * LOCAL_STORAGE_DIR) are read from Supabase.
 */
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { getRuntimeSettings, rest, supabaseConfigFromEnv } from "./lib/supabase-rest.mjs";
<<<<<<< HEAD
import { numberFolderName } from "../src/lib/storage/number-folder.ts"; // Node 24 strips types natively
=======
>>>>>>> ec461ee5c29226621d598b2410a112b278f01f3f

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const limitIndex = args.indexOf("--limit");
const LIMIT = limitIndex >= 0 ? Math.max(1, Number(args[limitIndex + 1]) || 0) : Infinity;

<<<<<<< HEAD
=======


>>>>>>> ec461ee5c29226621d598b2410a112b278f01f3f
const SUPABASE = supabaseConfigFromEnv();
const SETTINGS = await getRuntimeSettings(SUPABASE, [
  "NEXTCLOUD_URL", "NEXTCLOUD_USER", "NEXTCLOUD_APP_PASSWORD", "NEXTCLOUD_BASE_FOLDER", "LOCAL_STORAGE_DIR",
]);
for (const name of ["NEXTCLOUD_URL", "NEXTCLOUD_USER", "NEXTCLOUD_APP_PASSWORD"]) {
  if (!SETTINGS[name]) {
    console.error(`Missing setting ${name} in Supabase (see docs/RUNTIME_SETTINGS.md)`);
    process.exit(78);
  }
}

const NC_URL = new URL(SETTINGS.NEXTCLOUD_URL);
const NC_USER = SETTINGS.NEXTCLOUD_USER;
const NC_PASS = SETTINGS.NEXTCLOUD_APP_PASSWORD;
const BASE_FOLDER = (SETTINGS.NEXTCLOUD_BASE_FOLDER || "AzWA/media").split("/").filter(Boolean);
const STORAGE_ROOT = path.resolve(SETTINGS.LOCAL_STORAGE_DIR || "./storage/media");

// https only; plain http is tolerated solely for loopback (credentials never leave the machine).
if (NC_URL.protocol !== "https:" && !["127.0.0.1", "localhost"].includes(NC_URL.hostname)) {
  console.error("NEXTCLOUD_URL must use https");
  process.exit(78);
}

const origin = NC_URL.origin + NC_URL.pathname.replace(/\/+$/, "");
const authorization = `Basic ${Buffer.from(`${NC_USER}:${NC_PASS}`).toString("base64")}`;
const davRoot = `${origin}/remote.php/dav/files/${encodeURIComponent(NC_USER)}`;
const davUrl = (segments) =>
  [davRoot, ...segments.map((segment) => encodeURIComponent(segment))].join("/");
const folderLabel = `${NC_URL.host}/${BASE_FOLDER.join("/")}`;

const knownFolders = new Set();
async function ensureFolders(segments) {
  for (let depth = 1; depth <= segments.length; depth += 1) {
    const folder = segments.slice(0, depth);
    const id = folder.join("/");
    if (knownFolders.has(id)) continue;
    const response = await fetch(davUrl(folder), {
      method: "MKCOL",
      headers: { Authorization: authorization },
      signal: AbortSignal.timeout(20_000),
    });
    if (response.status !== 201 && response.status !== 405) {
      throw new Error(`MKCOL /${id} failed (HTTP ${response.status})`);
    }
    knownFolders.add(id);
  }
}

function safeSegments(key) {
  const segments = key.split("/").map((p) => p.trim()).filter(Boolean);
  if (segments.length === 0 || segments.some((s) => s === "." || s === ".." || s.includes("\\"))) {
    throw new Error("unsafe storage_path");
  }
  return segments;
}

function localPath(key) {
  const full = path.resolve(STORAGE_ROOT, path.normalize(key));
  if (!full.startsWith(STORAGE_ROOT + path.sep)) throw new Error("path escapes LOCAL_STORAGE_DIR");
  return full;
}

const supabase = (pathAndQuery, init) => rest(SUPABASE, pathAndQuery, init);
<<<<<<< HEAD

// New home: <number folder>/<old relative path>. The old path is only used to find the local file.
let NUMBER_FOLDERS = new Map();
function newKey(row) {
  const folder = NUMBER_FOLDERS.get(row.whatsapp_number_id) ?? numberFolderName(null);
  return `${folder}/${row.storage_path}`;
}
=======
>>>>>>> ec461ee5c29226621d598b2410a112b278f01f3f

async function migrateOne(row) {
  const key = newKey(row);
  const keySegments = safeSegments(key);
  const file = localPath(row.storage_path);

  const bytes = await fs.readFile(file); // throws ENOENT when the local file is missing
  const sha = createHash("sha256").update(bytes).digest("hex");
  if (row.file_size && Number(row.file_size) > 0 && bytes.byteLength !== Number(row.file_size)) {
    throw new Error(`size mismatch (db ${row.file_size} vs disk ${bytes.byteLength})`);
  }
  if (row.sha256 && /^[a-f0-9]{64}$/i.test(row.sha256) && row.sha256.toLowerCase() !== sha) {
    throw new Error("sha256 mismatch between database and local file");
  }
  if (!APPLY) return { bytes: bytes.byteLength, dryRun: true };

  const target = [...BASE_FOLDER, ...keySegments];
  await ensureFolders(target.slice(0, -1));

  const put = await fetch(davUrl(target), {
    method: "PUT",
    headers: {
      Authorization: authorization,
      "Content-Type": row.mime_type || "application/octet-stream",
      "Content-Length": String(bytes.byteLength),
      "OC-Checksum": `SHA256:${sha}`,
    },
    body: new Uint8Array(bytes),
    signal: AbortSignal.timeout(180_000),
  });
  if (put.status !== 201 && put.status !== 204) {
    throw new Error(`PUT failed (HTTP ${put.status})`);
  }

  // Read back and verify before touching the database.
  const back = await fetch(davUrl(target), {
    headers: { Authorization: authorization },
    signal: AbortSignal.timeout(180_000),
  });
  if (!back.ok) throw new Error(`verify GET failed (HTTP ${back.status})`);
  const copy = Buffer.from(await back.arrayBuffer());
  if (copy.byteLength !== bytes.byteLength || createHash("sha256").update(copy).digest("hex") !== sha) {
    throw new Error("uploaded copy does not match the local file");
  }

  await supabase(`media?id=eq.${row.id}&storage_provider=eq.local`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ storage_provider: "nextcloud", storage_bucket: folderLabel, storage_path: key }),
  });
  return { bytes: bytes.byteLength, dryRun: false };
}

async function main() {
  console.log(`Mode: ${APPLY ? "APPLY" : "DRY RUN (no changes)"} · Nextcloud: ${folderLabel}`);
  console.log(`Local root: ${STORAGE_ROOT}`);

  const numbers = await (await supabase("whatsapp_numbers?select=id,display_phone_number")).json();
  NUMBER_FOLDERS = new Map(numbers.map((n) => [n.id, numberFolderName(n.display_phone_number)]));

  const listing = await (
    await supabase(
      "media?select=id,storage_path,file_size,sha256,mime_type,whatsapp_number_id" +
        "&storage_provider=eq.local&download_status=eq.downloaded&storage_path=not.is.null" +
        "&order=created_at.asc&limit=5000",
    )
  ).json();

  const rows = listing.slice(0, LIMIT === Infinity ? undefined : LIMIT);
  console.log(`Rows on local disk to migrate: ${listing.length}${rows.length < listing.length ? ` (processing ${rows.length})` : ""}`);

  let ok = 0;
  let totalBytes = 0;
  const failures = [];
  for (const [index, row] of rows.entries()) {
    try {
      const result = await migrateOne(row);
      ok += 1;
      totalBytes += result.bytes;
      if ((index + 1) % 25 === 0 || index === rows.length - 1) {
        console.log(`  ${index + 1}/${rows.length} ok=${ok} failed=${failures.length}`);
      }
    } catch (error) {
      failures.push({ id: row.id, key: row.storage_path, error: error?.code === "ENOENT" ? "local file missing" : String(error?.message ?? error) });
    }
  }

  console.log(`\nDone. ${APPLY ? "Migrated" : "Verified readable"}: ${ok} (${(totalBytes / 1048576).toFixed(1)} MiB) · failed: ${failures.length}`);
  for (const failure of failures.slice(0, 50)) console.log(`  FAIL ${failure.id} ${failure.key} — ${failure.error}`);
  if (!APPLY) console.log("\nNothing was changed. Re-run with --apply to migrate.");
  process.exit(failures.length ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
