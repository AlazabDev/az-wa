/**
 * Runtime configuration — server only. SINGLE SOURCE: Supabase.
 *
 * Plain values live in public.system_settings (key `config.<NAME>`); secrets live in
 * Supabase Vault and are decrypted server-side by backend_get_runtime_settings
 * (service_role only). The ONLY values read from the local environment are the ones
 * needed to reach Supabase itself (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
 * SUPABASE_PUBLISHABLE_KEY) — they cannot be stored in the system they unlock.
 *
 * Results are cached for 60 s. If Supabase is briefly unreachable the last known
 * values keep being served instead of taking the app down.
 */

/** Non-secret fallbacks, applied only when a key is absent in Supabase. */
export const SETTING_DEFAULTS = {
  META_GRAPH_VERSION: "v26.0",
  META_WEBHOOK_PUBLIC_URL: "https://wa.alazab.com/webhooks/meta/whatsapp",
  PUBLIC_APP_URL: "https://wa.alazab.com",
  NEXTCLOUD_BASE_FOLDER: "AzWA/media",
  LOCAL_STORAGE_DIR: "./storage/media",
} as const satisfies Record<string, string>;

export type SettingFetcher = (
  keys: string[],
) => Promise<Array<{ key: string; value: string | null }>>;

const TTL_MS = 60_000;
const MISSING_TTL_MS = 15_000;

type Entry = { value: string | undefined; expires: number };
const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<void>>();

async function defaultFetcher(keys: string[]) {
  const { supabaseRuntimeAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseRuntimeAdmin.rpc("backend_get_runtime_settings", {
    p_keys: keys,
  });
  if (error) throw new Error(error.message);
  return (data ?? []) as Array<{ key: string; value: string | null }>;
}

let fetcher: SettingFetcher = defaultFetcher;

/** Test hook: replace (or restore with no argument) the Supabase fetcher and clear the cache. */
export function __setSettingsFetcherForTests(next?: SettingFetcher): void {
  fetcher = next ?? defaultFetcher;
  cache.clear();
  inflight.clear();
}

/** Drop cached values (call after changing a setting from the app). */
export function invalidateSettings(): void {
  cache.clear();
}

async function refresh(keys: string[]): Promise<void> {
  const id = [...keys].sort().join(",");
  const running = inflight.get(id);
  if (running) return running;

  const job = (async () => {
    const rows = await fetcher(keys);
    const found = new Map(rows.map((row) => [row.key, row.value ?? undefined] as const));
    const now = Date.now();
    for (const key of keys) {
      const value = found.get(key)?.trim() || undefined;
      cache.set(key, { value, expires: now + (value === undefined ? MISSING_TTL_MS : TTL_MS) });
    }
  })().finally(() => inflight.delete(id));

  inflight.set(id, job);
  return job;
}

/** Reads several settings in one round trip. Missing keys resolve to their default, else undefined. */
export async function getSettings<K extends string>(
  keys: readonly K[],
): Promise<Record<K, string | undefined>> {
  const now = Date.now();
  const stale = keys.filter((key) => !((cache.get(key)?.expires ?? 0) > now));

  if (stale.length > 0) {
    try {
      await refresh(stale);
    } catch (error) {
      const everyKeyKnown = stale.every((key) => cache.has(key));
      if (!everyKeyKnown) {
        throw new Error(
          `Runtime settings are unavailable (${error instanceof Error ? error.message : "unknown error"})`,
        );
      }
      // Serve last known values; retry shortly instead of on every request.
      for (const key of stale) {
        const entry = cache.get(key)!;
        cache.set(key, { ...entry, expires: now + MISSING_TTL_MS });
      }
    }
  }

  const result = {} as Record<K, string | undefined>;
  for (const key of keys) {
    const value = cache.get(key)?.value;
    result[key] = value ?? (SETTING_DEFAULTS as Record<string, string>)[key];
  }
  return result;
}

export async function getSetting(key: string): Promise<string | undefined> {
  return (await getSettings([key]))[key];
}

export async function requireSetting(key: string): Promise<string> {
  const value = await getSetting(key);
  if (!value) throw new Error(`Missing required setting ${key} (set it in Supabase)`);
  return value;
}
