import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

// Operational scripts against a fake PostgREST. Verifies behaviour AND that secret values never reach stdout/stderr.
const SECRET_PASSWORD = "nc-app-PASSWORD-1234";
const SECRET_CRON = "cron-SECRET-abcdef";
const FAKE_META_TOKEN = "EAA" + "x".repeat(40);
let server, base, received, statusRows;
const tempDirs = [];

before(async () => {
  received = [];
  statusRows = [];
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const name = req.url.split("/rpc/")[1];
      received.push({ name, auth: req.headers.authorization ?? null, apikey: req.headers.apikey, body: body ? JSON.parse(body) : null });
      res.setHeader("Content-Type", "application/json");
      if (name === "backend_runtime_setting_status") return res.end(JSON.stringify(statusRows));
      res.end("null");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  try {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  } finally {
    for (const dir of tempDirs) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function run(script, args, key = "sb_secret_testkey") {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args], {
      env: {
        PATH: process.env.PATH,
        SUPABASE_URL: base,
        SUPABASE_SERVICE_ROLE_KEY: key,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => stdout += chunk);
    child.stderr.on("data", (chunk) => stderr += chunk);

    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`Script timed out: ${script}`));
    }, 15000);

    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });

    child.once("close", (status, signal) => {
      clearTimeout(timer);
      resolve({ status, signal, stdout, stderr });
    });
  });
}

function envFile() {
  const dir = mkdtempSync(join(tmpdir(), "azwa-"));
  tempDirs.push(dir);
  const file = join(dir, "az-wa.env");
  writeFileSync(file, [
    "# comment", "SUPABASE_URL=https://x.supabase.co", "SUPABASE_SERVICE_ROLE_KEY=svc",
    "NEXTCLOUD_URL=https://alazab.cloud", "NEXTCLOUD_USER='azwa'", `NEXTCLOUD_APP_PASSWORD=${SECRET_PASSWORD}`,
    `export AZWA_CRON_SECRET="${SECRET_CRON}"`, `META_SYSTEM_USER_TOKEN=${FAKE_META_TOKEN}`, "UNKNOWN_THING=1", "NEXTCLOUD_BASE_FOLDER=",
  ].join("\n"));
  return file;
}

describe("push-env-to-supabase", () => {
  it("dry run changes nothing and prints no values", async () => {
    received.length = 0;
    const r = await run("scripts/push-env-to-supabase.mjs", ["--file", envFile()]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(received.length, 0);
    assert.match(r.stdout, /would\s+NEXTCLOUD_APP_PASSWORD\s+-> Vault/);
    assert.doesNotMatch(r.stdout + r.stderr, new RegExp(`${SECRET_PASSWORD}|${SECRET_CRON}|${FAKE_META_TOKEN}`));
  });

  it("--apply stores secrets as secret, plain as plain, skips Meta/bootstrap/empty, never echoes values", async () => {
    received.length = 0;
    const r = await run("scripts/push-env-to-supabase.mjs", ["--apply", "--file", envFile()]);
    assert.equal(r.status, 0, r.stderr);
    const byKey = Object.fromEntries(received.map((c) => [c.body.p_key, c.body]));
    assert.deepEqual(Object.keys(byKey).sort(), ["AZWA_CRON_SECRET", "NEXTCLOUD_APP_PASSWORD", "NEXTCLOUD_URL", "NEXTCLOUD_USER"]);
    assert.equal(byKey.NEXTCLOUD_APP_PASSWORD.p_is_secret, true);
    assert.equal(byKey.NEXTCLOUD_APP_PASSWORD.p_value, SECRET_PASSWORD);
    assert.equal(byKey.AZWA_CRON_SECRET.p_value, SECRET_CRON);
    assert.equal(byKey.NEXTCLOUD_USER.p_is_secret, false);
    assert.equal(byKey.NEXTCLOUD_USER.p_value, "azwa"); // quotes stripped
    assert.match(r.stdout, /META_SYSTEM_USER_TOKEN\s+not read any more/);
    assert.match(r.stdout, /SUPABASE_SERVICE_ROLE_KEY\s+kept locally/);
    assert.doesNotMatch(r.stdout + r.stderr, new RegExp(`${SECRET_PASSWORD}|${SECRET_CRON}|${FAKE_META_TOKEN}`));
  });

  it("opaque sb_secret keys are sent as apikey only; legacy JWT keys also as Bearer", async () => {
    received.length = 0;
    await run("scripts/push-env-to-supabase.mjs", ["--apply", "--file", envFile()], "sb_secret_abc");
    assert.equal(received[0].auth, null);
    assert.equal(received[0].apikey, "sb_secret_abc");
    received.length = 0;
    await run("scripts/push-env-to-supabase.mjs", ["--apply", "--file", envFile()], "eyJ.legacy.jwt");
    assert.equal(received[0].auth, "Bearer eyJ.legacy.jwt");
  });
});

describe("check-runtime-settings", () => {
  it("fails and names only the missing keys", async () => {
    statusRows = [{ key: "NEXTCLOUD_URL" }, { key: "NEXTCLOUD_USER" }];
    const r = await run("scripts/check-runtime-settings.mjs", []);
    assert.equal(r.status, 78);
    assert.match(r.stderr, /AZWA_CRON_SECRET/);
    assert.match(r.stderr, /NEXTCLOUD_APP_PASSWORD/);
    assert.doesNotMatch(r.stderr, /NEXTCLOUD_URL\n/);
  });

  it("passes when every required key exists", async () => {
    statusRows = ["AZWA_CRON_SECRET", "NEXTCLOUD_URL", "NEXTCLOUD_USER", "NEXTCLOUD_APP_PASSWORD"].map((key) => ({ key }));
    const r = await run("scripts/check-runtime-settings.mjs", []);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Runtime settings OK/);
  });
});
