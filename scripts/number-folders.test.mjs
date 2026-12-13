import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

const { numberFolderName, UNASSIGNED_FOLDER } = await import("../src/lib/storage/number-folder.ts");

describe("numberFolderName", () => {
  it("uses the digits of the display number", () => {
    assert.equal(numberFolderName("+20 10 92750351"), "201092750351");
    assert.equal(numberFolderName("+1 555-724-5001"), "15557245001");
    assert.equal(numberFolderName("(206) 479-5608"), "2064795608");
  });
  it("falls back to 'unassigned' for missing or implausible values", () => {
    for (const value of [null, undefined, "", "abc", "12345", "1".repeat(21)]) {
      assert.equal(numberFolderName(value), UNASSIGNED_FOLDER);
    }
  });
});

// ---- scripts against a fake Supabase (PostgREST) + fake Nextcloud (WebDAV) on loopback ----
const NUMBERS = [
  { id: "n1", display_phone_number: "+20 10 92750351" },
  { id: "n2", display_phone_number: "+20 11 46397010" },
  { id: "n3", display_phone_number: "+20 10 92750351" }, // duplicate display number must not create a 2nd folder
];
let server, base, dav, patches, mediaRows, localRoot;

before(async () => {
  server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const data = Buffer.concat(chunks);
      const url = req.url;
      const json = (value, status = 200) => { res.statusCode = status; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(value)); };

      if (url.includes("/rpc/backend_get_runtime_settings")) {
        return json([
          { key: "NEXTCLOUD_URL", value: base }, { key: "NEXTCLOUD_USER", value: "azwa" },
          { key: "NEXTCLOUD_APP_PASSWORD", value: "pw" }, { key: "NEXTCLOUD_BASE_FOLDER", value: "AzWA/media" },
          { key: "LOCAL_STORAGE_DIR", value: localRoot },
        ]);
      }
      if (url.startsWith("/rest/v1/whatsapp_numbers")) return json(NUMBERS);
      if (url.startsWith("/rest/v1/media") && req.method === "GET") return json(mediaRows);
      if (url.startsWith("/rest/v1/media") && req.method === "PATCH") { patches.push({ url, body: JSON.parse(data.toString()) }); return json(null, 204); }

      const path = decodeURIComponent((url.split("/remote.php/dav/files/azwa")[1] ?? ""));
      if (req.headers.authorization !== `Basic ${Buffer.from("azwa:pw").toString("base64")}`) { res.statusCode = 401; return res.end(); }
      dav.calls.push(`${req.method} ${path}`);
      if (req.method === "MKCOL") { if (dav.dirs.has(path)) { res.statusCode = 405; return res.end(); } dav.dirs.add(path); res.statusCode = 201; return res.end(); }
      if (req.method === "PUT") { dav.files.set(path, data); res.statusCode = 201; return res.end(); }
      if (req.method === "GET") { const f = dav.files.get(path); res.statusCode = f ? 200 : 404; return res.end(f); }
      res.statusCode = 405; res.end();
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

beforeEach(() => {
  dav = { calls: [], dirs: new Set(), files: new Map() };
  patches = [];
  localRoot = mkdtempSync(join(tmpdir(), "azwa-media-"));
  mediaRows = [];
});

// Async on purpose: the fake servers live in this process, a blocking spawn would deadlock.
function run(script, args = []) {
  return new Promise((resolve) => {
    execFile(process.execPath, [script, ...args],
      { env: { PATH: process.env.PATH, SUPABASE_URL: base, SUPABASE_SERVICE_ROLE_KEY: "sb_secret_x" }, encoding: "utf8", timeout: 30_000 },
      (error, stdout, stderr) => resolve({ status: error ? (error.code ?? 1) : 0, stdout, stderr }));
  });
}

describe("create-number-folders", () => {
  it("dry run lists folders and changes nothing", async () => {
    const r = await run("scripts/create-number-folders.mjs");
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /would create\s+201092750351/);
    assert.match(r.stdout, /would create\s+201146397010/);
    assert.equal(dav.calls.length, 0);
  });

  it("--apply creates base + one folder per distinct number + unassigned, and is idempotent", async () => {
    let r = await run("scripts/create-number-folders.mjs", ["--apply"]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual([...dav.dirs].sort(), [
      "/AzWA", "/AzWA/media", "/AzWA/media/201092750351", "/AzWA/media/201146397010", "/AzWA/media/unassigned",
    ]);
    const before = dav.calls.length;
    r = await run("scripts/create-number-folders.mjs", ["--apply"]); // 405 = already exists -> still success
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /exists\s+201092750351/);
    assert.ok(dav.calls.length > before);
  });
});

describe("migrate-local-to-nextcloud with per-number folders", () => {
  function seed(bytes = Buffer.from("local-file-bytes")) {
    mkdirSync(join(localRoot, "2026/10/img"), { recursive: true });
    writeFileSync(join(localRoot, "2026/10/img/m1.jpg"), bytes);
    mediaRows = [{ id: "m1", storage_path: "2026/10/img/m1.jpg", file_size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), mime_type: "image/jpeg", whatsapp_number_id: "n1" }];
    return bytes;
  }

  it("dry run verifies the local file and changes nothing", async () => {
    seed();
    const r = await run("scripts/migrate-local-to-nextcloud.mjs");
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(dav.calls.length, 0);
    assert.equal(patches.length, 0);
  });

  it("--apply uploads into <number>/<old path>, verifies, then switches provider AND storage_path", async () => {
    const bytes = seed();
    const r = await run("scripts/migrate-local-to-nextcloud.mjs", ["--apply"]);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const target = "/AzWA/media/201092750351/2026/10/img/m1.jpg";
    assert.deepEqual(dav.files.get(target), bytes);
    assert.equal(patches.length, 1);
    assert.match(patches[0].url, /id=eq\.m1/);
    assert.match(patches[0].url, /storage_provider=eq\.local/);
    assert.equal(patches[0].body.storage_provider, "nextcloud");
    assert.equal(patches[0].body.storage_path, "201092750351/2026/10/img/m1.jpg");
    // read-back verification happened before the database was touched
    assert.ok(dav.calls.indexOf(`GET ${target}`) > dav.calls.indexOf(`PUT ${target}`));
  });

  it("does NOT touch the database when the local file is missing", async () => {
    mediaRows = [{ id: "m9", storage_path: "2026/10/img/gone.jpg", file_size: 5, sha256: null, mime_type: "image/jpeg", whatsapp_number_id: "n1" }];
    const r = await run("scripts/migrate-local-to-nextcloud.mjs", ["--apply"]);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /local file missing/);
    assert.equal(patches.length, 0);
  });
});

describe("production paths use the per-number folder", () => {
  it("inbound media and the diagnostic both build keys under the number folder", async () => {
    const { readFileSync } = await import("node:fs");
    const media = readFileSync("src/lib/meta/media.server.ts", "utf8");
    assert.match(media, /key: `\$\{input\.numberFolder\}\/\$\{year\}\/\$\{month\}\/\$\{folder\}\/\$\{input\.mediaId\}\.\$\{extension\}`/);
    assert.match(media, /numberFolderName\(number\?\.display_phone_number\)/);
    const diag = readFileSync("src/lib/meta/inbound-diagnostic.functions.ts", "utf8");
    assert.match(diag, /numberFolderName\(num\.display_phone_number\)/);
  });
});
