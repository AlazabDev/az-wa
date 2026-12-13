import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

// Run with: node --experimental-strip-types --test scripts/nextcloud-storage.test.mjs
// (Node 24+ strips types natively). nextcloud.server.ts has no path-alias imports.
const mod = await import("../src/lib/storage/nextcloud.server.ts");
const {
  checkNextcloudConnection,
  deleteNextcloudObject,
  getNextcloudObject,
  nextcloudFolderLabel,
  putNextcloudObject,
  setNextcloudSettingsLoader,
} = mod;

const realFetch = globalThis.fetch;
// Settings come from Supabase in production; tests inject them (no process.env involved).
let settings;
const loader = async (keys) => Object.fromEntries(keys.map((key) => [key, settings[key]]));

function mockFetch(handler) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const call = { url: String(url), method: init.method ?? "GET", headers: init.headers ?? {}, body: init.body };
    calls.push(call);
    return handler(call);
  };
  return calls;
}

describe("nextcloud storage (WebDAV)", () => {
  beforeEach(() => {
    settings = {
      NEXTCLOUD_URL: "https://alazab.cloud",
      NEXTCLOUD_USER: "azwa",
      NEXTCLOUD_APP_PASSWORD: "app-pass",
      NEXTCLOUD_BASE_FOLDER: "AzWA/media",
    };
    setNextcloudSettingsLoader(loader);
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    setNextcloudSettingsLoader();
  });

  it("creates parent folders, then PUTs with length, checksum and basic auth", async () => {
    const calls = mockFetch(() => new Response(null, { status: 201 }));
    const result = await putNextcloudObject({ key: "2026/12/img/abc.jpg", body: Buffer.from("hello"), contentType: "image/jpeg" });

    assert.deepEqual(
      calls.filter((c) => c.method === "MKCOL").map((c) => c.url.replace("https://alazab.cloud/remote.php/dav/files/azwa", "")),
      ["/AzWA", "/AzWA/media", "/AzWA/media/2026", "/AzWA/media/2026/12", "/AzWA/media/2026/12/img"],
    );
    const put = calls.find((c) => c.method === "PUT");
    assert.equal(put.url, "https://alazab.cloud/remote.php/dav/files/azwa/AzWA/media/2026/12/img/abc.jpg");
    assert.equal(put.headers["Content-Length"], "5");
    assert.match(put.headers["OC-Checksum"], /^SHA256:[a-f0-9]{64}$/);
    assert.equal(put.headers.Authorization, `Basic ${Buffer.from("azwa:app-pass").toString("base64")}`);
    assert.equal(result.size, 5);
    assert.equal(result.status, 201);
  });

  it("treats 405 on MKCOL as already-exists and 204 on PUT as overwrite", async () => {
    mockFetch((c) => new Response(null, { status: c.method === "MKCOL" ? 405 : 204 }));
    const result = await putNextcloudObject({ key: "other/b.txt", body: Buffer.from("x") });
    assert.equal(result.status, 204);
  });

  it("fails loudly on a rejected upload", async () => {
    mockFetch((c) => new Response("denied", { status: c.method === "PUT" ? 403 : 201 }));
    await assert.rejects(putNextcloudObject({ key: "x1/y.bin", body: Buffer.from("x") }), /Nextcloud upload failed \(HTTP 403\)/);
  });

  it("rejects path traversal and non-https servers", async () => {
    mockFetch(() => new Response(null, { status: 201 }));
    await assert.rejects(putNextcloudObject({ key: "../etc/passwd", body: Buffer.from("x") }), /Invalid storage path/);
    settings.NEXTCLOUD_URL = "http://alazab.cloud";
    await assert.rejects(putNextcloudObject({ key: "a.txt", body: Buffer.from("x") }), /https/);
  });

  it("enforces the 25 MiB cap", async () => {
    mockFetch(() => new Response(null, { status: 201 }));
    await assert.rejects(putNextcloudObject({ key: "big.bin", body: Buffer.alloc(25 * 1024 * 1024 + 1) }), /25 MiB/);
  });

  it("buffers web streams and enforces the cap while reading", async () => {
    const calls = mockFetch(() => new Response(null, { status: 201 }));
    const stream = new ReadableStream({ start(c) { c.enqueue(new Uint8Array([1, 2, 3])); c.enqueue(new Uint8Array([4])); c.close(); } });
    const result = await putNextcloudObject({ key: "s1/s.bin", body: stream });
    assert.equal(result.size, 4);
    assert.equal(calls.find((c) => c.method === "PUT").headers["Content-Length"], "4");
  });

  it("forwards Range on reads and tolerates missing objects on delete", async () => {
    const calls = mockFetch((c) => (c.method === "DELETE" ? new Response(null, { status: 404 }) : new Response("data", { status: 206 })));
    const res = await getNextcloudObject("2026/12/img/abc.jpg", "bytes=0-9");
    assert.equal(res.status, 206);
    assert.equal(calls[0].headers.Range, "bytes=0-9");
    await deleteNextcloudObject("2026/12/img/abc.jpg");
  });

  it("reports missing Supabase settings instead of guessing", async () => {
    settings = { NEXTCLOUD_URL: "https://alazab.cloud" };
    mockFetch(() => new Response(null, { status: 201 }));
    await assert.rejects(
      putNextcloudObject({ key: "a/b.txt", body: Buffer.from("x") }),
      /Missing Nextcloud settings in Supabase: NEXTCLOUD_USER, NEXTCLOUD_APP_PASSWORD/,
    );
    assert.match((await checkNextcloudConnection()).detail, /not configured in Supabase/);
  });

<<<<<<< HEAD
=======
  it("reports missing Supabase settings instead of guessing", async () => {
    settings = { NEXTCLOUD_URL: "https://alazab.cloud" };
    mockFetch(() => new Response(null, { status: 201 }));
    await assert.rejects(
      putNextcloudObject({ key: "a/b.txt", body: Buffer.from("x") }),
      /Missing Nextcloud settings in Supabase: NEXTCLOUD_USER, NEXTCLOUD_APP_PASSWORD/,
    );
    assert.match((await checkNextcloudConnection()).detail, /not configured in Supabase/);
  });

>>>>>>> ec461ee5c29226621d598b2410a112b278f01f3f
  it("connection check separates auth failure from success", async () => {
    mockFetch(() => new Response(null, { status: 401 }));
    assert.deepEqual(await checkNextcloudConnection(), { ok: false, detail: "HTTP 401 · invalid user or app password" });
    mockFetch(() => new Response(null, { status: 207 }));
    assert.equal((await checkNextcloudConnection()).ok, true);
    assert.equal(await nextcloudFolderLabel(), "alazab.cloud/AzWA/media");
  });
});
