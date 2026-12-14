// Minimal PostgREST helper for operational scripts (no dependencies, never logs secrets).
import { readFileSync } from "node:fs";

/** Parses KEY=value lines (optional `export`, quotes, comments). Values are never printed. */
export function parseEnv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[match[1]] = value;
  }
  return out;
}

/**
 * The only two values that must exist locally: how to reach Supabase. They are taken from the
 * process environment if present, otherwise read from the env file — and ONLY these two keys are
 * read from it, so nothing else in that file is loaded into the shell or the process.
 */
export function supabaseConfigFromEnv() {
  let url = (process.env.SUPABASE_URL ?? "").trim();
  let key = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (!url || !key) {
    const file = process.env.AZWA_ENV_FILE || "/etc/az-wa/az-wa.env";
    try {
      const values = parseEnv(readFileSync(file, "utf8"));
      url ||= (values.SUPABASE_URL ?? "").trim();
      key ||= (values.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
    } catch {
      /* reported below */
    }
  }
  url = url.replace(/\/+$/, "");
  if (!url || !key) {
    console.error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required: set them or put them in /etc/az-wa/az-wa.env (or AZWA_ENV_FILE).");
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
