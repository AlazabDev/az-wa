// Minimal PostgREST helper for operational scripts (no dependencies, never logs secrets).
export function supabaseConfigFromEnv() {
  const url = (process.env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (!url || !key) {
    console.error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required (the only local variables the app needs).");
    process.exit(78);
  }
  return { url, key };
}

function headers(key, extra = {}) {
  const base = { apikey: key, "Content-Type": "application/json", ...extra };
  // New-style opaque keys (sb_secret_...) are not JWTs and must not be sent as a Bearer token.
  if (!key.startsWith("sb_")) base.Authorization = `Bearer ${key}`;
  return base;
}

export async function rest({ url, key }, pathAndQuery, init = {}) {
  const response = await fetch(`${url}/rest/v1/${pathAndQuery}`, {
    ...init,
    headers: headers(key, init.headers),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(`Supabase HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`);
  }
  return response;
}

export async function rpc(config, name, args) {
  const response = await rest(config, `rpc/${name}`, { method: "POST", body: JSON.stringify(args ?? {}) });
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

export async function getRuntimeSettings(config, keys) {
  const rows = (await rpc(config, "backend_get_runtime_settings", { p_keys: keys })) ?? [];
  return Object.fromEntries(rows.map((row) => [row.key, row.value]));
}
