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
 * Needs: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, NEXTCLOUD_URL, NEXTCLOUD_USER,
 *        NEXTCLOUD_APP_PASSWORD, optional NEXTCLOUD_BASE_FOLDER, LOCAL_STORAGE_DIR.
 */
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const limitIndex = args.indexOf("--limit");
const LIMIT = limitIndex >= 0 ? Math.max(1, Number(args[limitIndex + 1]) || 0) : Infinity;

function env(name, required = true) {
  const value = (process.env[name] ?? "").trim();
  if (!value && required) {
    console.error(`Missing required environment variable ${name}`);
    process.exit(78);
  }
  return value;
}

const SUPABASE_URL = env("SUPABASE_URL").replace(/\/+$/, "");
const SERVICE_KEY = env("SUPABASE_SERVICE_ROLE_KEY");
const NC_URL = new URL(env("NEXTCLOUD_URL"));
const NC_USER = env("NEXTCLOUD_USER");
const NC_PASS = env("NEXTCLOUD_APP_PASSWORD");
const BASE_FOLDER = (env("NEXTCLOUD_BASE_FOLDER", false) || "AzWA/media").split("/").filter(Boolean);
const STORAGE_ROOT = path.resolve(env("LOCAL_STORAGE_DIR", false) || "./storage/media");

if (NC_URL.protocol !== "https:") {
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

async function supabase(pathAndQuery, init = {}) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${pathAndQuery}`, {
    ...init,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(`Supabase HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
  }
  return response;
}

async function migrateOne(row) {
  const keySegments = safeSegments(row.storage_path);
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
    body: JSON.stringify({ storage_provider: "nextcloud", storage_bucket: folderLabel }),
  });
  return { bytes: bytes.byteLength, dryRun: false };
}

async function main() {
  console.log(`Mode: ${APPLY ? "APPLY" : "DRY RUN (no changes)"} · Nextcloud: ${folderLabel}`);
  console.log(`Local root: ${STORAGE_ROOT}`);

  const listing = await (
    await supabase(
      "media?select=id,storage_path,file_size,sha256,mime_type" +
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
