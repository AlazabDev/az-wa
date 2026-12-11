import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";

// node --experimental-strip-types --test scripts/config-settings.test.mjs
const { getSetting, getSettings, requireSetting, invalidateSettings, __setSettingsFetcherForTests, SETTING_DEFAULTS } =
  await import("../src/lib/config.server.ts");

describe("runtime settings (Supabase is the only source)", () => {
  let calls;
  let store;
  let fail;
  beforeEach(() => {
    calls = [];
    store = { NEXTCLOUD_URL: "https://alazab.cloud", AZWA_CRON_SECRET: "  cron-secret  " };
    fail = false;
    __setSettingsFetcherForTests(async (keys) => {
      calls.push([...keys]);
      if (fail) throw new Error("network down");
      return keys.filter((key) => key in store).map((key) => ({ key, value: store[key] }));
    });
  });
  afterEach(() => __setSettingsFetcherForTests());

  it("batches keys into one round trip, trims values and serves repeats from cache", async () => {
    const values = await getSettings(["NEXTCLOUD_URL", "AZWA_CRON_SECRET"]);
    assert.equal(values.NEXTCLOUD_URL, "https://alazab.cloud");
    assert.equal(values.AZWA_CRON_SECRET, "cron-secret");
    await getSettings(["NEXTCLOUD_URL", "AZWA_CRON_SECRET"]);
    assert.equal(calls.length, 1);
  });

  it("applies non-secret defaults only when Supabase has no value", async () => {
    assert.equal(await getSetting("META_GRAPH_VERSION"), SETTING_DEFAULTS.META_GRAPH_VERSION);
    store.META_GRAPH_VERSION = "v24.0";
    invalidateSettings();
    assert.equal(await getSetting("META_GRAPH_VERSION"), "v24.0");
  });

  it("never invents values for secrets and requireSetting fails loudly", async () => {
    assert.equal(await getSetting("NEXTCLOUD_APP_PASSWORD"), undefined);
    await assert.rejects(requireSetting("NEXTCLOUD_APP_PASSWORD"), /Missing required setting NEXTCLOUD_APP_PASSWORD/);
  });

  it("does not read the local environment", async () => {
    process.env.NEXTCLOUD_USER = "from-env";
    try {
      assert.equal(await getSetting("NEXTCLOUD_USER"), undefined);
    } finally {
      delete process.env.NEXTCLOUD_USER;
    }
  });

  it("fails when Supabase is unreachable and nothing is cached", async () => {
    fail = true;
    await assert.rejects(getSetting("NEXTCLOUD_URL"), /Runtime settings are unavailable/);
  });

  it("keeps serving the last known value after expiry while Supabase is unreachable", async () => {
    mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
    try {
      assert.equal(await getSetting("NEXTCLOUD_URL"), "https://alazab.cloud");
      mock.timers.tick(61_000); // past the 60 s TTL
      fail = true;
      assert.equal(await getSetting("NEXTCLOUD_URL"), "https://alazab.cloud");
      const attempts = calls.length;
      await getSetting("NEXTCLOUD_URL"); // retry is throttled, not hammered on every request
      assert.equal(calls.length, attempts);
      fail = false;
      store.NEXTCLOUD_URL = "https://new.example";
      mock.timers.tick(16_000);
      assert.equal(await getSetting("NEXTCLOUD_URL"), "https://new.example");
    } finally {
      mock.timers.reset();
    }
  });
});
