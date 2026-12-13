import { createHash } from "node:crypto";

/**
 * Nextcloud object storage over WebDAV — server only.
 *
 * Files live under:  <NEXTCLOUD_URL>/remote.php/dav/files/<user>/<NEXTCLOUD_BASE_FOLDER>/<key>
 * The app authenticates with a dedicated Nextcloud *app password* (never the
 * account password) and serves files to browsers through its own tokenised
 * /api/public/files/<token> route, so Nextcloud credentials never leave the server.
 */

export const NEXTCLOUD_PROVIDER = "nextcloud";
export const MAX_NEXTCLOUD_MEDIA_BYTES = 25 * 1024 * 1024;

export type NextcloudUploadResult = {
  folder: string;
  key: string;
  size: number;
  sha256: string;
  status: number;
};

type NextcloudConfig = {
  origin: string;
  user: string;
  authorization: string;
  baseFolder: string[];
};

type SettingsLoader = (keys: readonly string[]) => Promise<Record<string, string | undefined>>;

const SETTING_KEYS = [
  "NEXTCLOUD_URL",
  "NEXTCLOUD_USER",
  "NEXTCLOUD_APP_PASSWORD",
  "NEXTCLOUD_BASE_FOLDER",
] as const;

let settingsLoader: SettingsLoader | null = null;

/** Test hook: supply settings without Supabase. Call with no argument to restore. */
export function setNextcloudSettingsLoader(loader?: SettingsLoader): void {
  settingsLoader = loader ?? null;
}

async function loadSettings(): Promise<Record<(typeof SETTING_KEYS)[number], string | undefined>> {
  const loader: SettingsLoader =
    settingsLoader ?? (await import("@/lib/config.server")).getSettings;
  const values = await loader(SETTING_KEYS);
  return {
    NEXTCLOUD_URL: values["NEXTCLOUD_URL"]?.trim() || undefined,
    NEXTCLOUD_USER: values["NEXTCLOUD_USER"]?.trim() || undefined,
    NEXTCLOUD_APP_PASSWORD: values["NEXTCLOUD_APP_PASSWORD"]?.trim() || undefined,
    NEXTCLOUD_BASE_FOLDER: values["NEXTCLOUD_BASE_FOLDER"]?.trim() || undefined,
  };
}

function splitPath(value: string): string[] {
  return value
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean);
}

function assertSafeSegments(segments: string[]): void {
  for (const segment of segments) {
    if (segment === "." || segment === ".." || segment.includes("\\") || segment.includes("\0")) {
      throw new Error("Invalid storage path");
    }
  }
}

export async function nextcloudConfigured(): Promise<boolean> {
  const values = await loadSettings();
  return Boolean(values.NEXTCLOUD_URL && values.NEXTCLOUD_USER && values.NEXTCLOUD_APP_PASSWORD);
}

async function readConfig(): Promise<NextcloudConfig> {
  const values = await loadSettings();
  const missing = SETTING_KEYS.filter(
    (key) => key !== "NEXTCLOUD_BASE_FOLDER" && !values[key],
  );
  if (missing.length > 0) {
    throw new Error(`Missing Nextcloud settings in Supabase: ${missing.join(", ")}`);
  }

  const url = new URL(values.NEXTCLOUD_URL as string);
  if (url.protocol !== "https:") throw new Error("NEXTCLOUD_URL must use https");
  const user = values.NEXTCLOUD_USER as string;
  const password = values.NEXTCLOUD_APP_PASSWORD as string;
  const baseFolder = splitPath(values.NEXTCLOUD_BASE_FOLDER ?? "AzWA/media");
  assertSafeSegments(baseFolder);

  return {
    origin: url.origin + url.pathname.replace(/\/+$/, ""),
    user,
    authorization: `Basic ${Buffer.from(`${user}:${password}`, "utf8").toString("base64")}`,
    baseFolder,
  };
}

function davRoot(config: NextcloudConfig): string {
  return `${config.origin}/remote.php/dav/files/${encodeURIComponent(config.user)}`;
}

function davUrl(config: NextcloudConfig, segments: string[]): string {
  return [davRoot(config), ...segments.map((segment) => encodeURIComponent(segment))].join("/");
}

/** Human-readable location shown in the admin UI (no secrets). */
export async function nextcloudFolderLabel(): Promise<string> {
  if (!(await nextcloudConfigured())) return "not configured";
  const config = await readConfig();
  return `${new URL(config.origin).host}/${config.baseFolder.join("/")}`;
}

const knownFolders = new Set<string>();

async function ensureFolders(config: NextcloudConfig, segments: string[]): Promise<void> {
  for (let depth = 1; depth <= segments.length; depth += 1) {
    const folder = segments.slice(0, depth);
    const cacheKey = `${config.origin}|${config.user}|${folder.join("/")}`;
    if (knownFolders.has(cacheKey)) continue;

    const response = await fetch(davUrl(config, folder), {
      method: "MKCOL",
      headers: { Authorization: config.authorization },
      signal: AbortSignal.timeout(20_000),
    });
    // 201 created · 405 already exists (Nextcloud answers 405 for an existing collection)
    if (response.status !== 201 && response.status !== 405) {
      const detail = (await response.text().catch(() => "")).slice(0, 300);
      throw new Error(
        `Nextcloud folder creation failed at /${folder.join("/")} (HTTP ${response.status})${detail ? `: ${detail}` : ""}`,
      );
    }
    knownFolders.add(cacheKey);
  }
}

async function toBuffer(
  body: ReadableStream<Uint8Array> | NodeJS.ReadableStream | Buffer | Uint8Array,
): Promise<Buffer> {
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body);

  const chunks: Buffer[] = [];
  let size = 0;
  const push = (chunk: Uint8Array | string) => {
    const buffer = typeof chunk === "string" ? Buffer.from(chunk) : Buffer.from(chunk);
    size += buffer.byteLength;
    if (size > MAX_NEXTCLOUD_MEDIA_BYTES) throw new Error("Media exceeds the 25 MiB limit");
    chunks.push(buffer);
  };

  if ("getReader" in body) {
    const reader = (body as ReadableStream<Uint8Array>).getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        push(value);
      }
    } catch (error) {
      await reader.cancel().catch(() => undefined);
      throw error;
    }
  } else {
    for await (const chunk of body as AsyncIterable<Uint8Array | string>) push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * Uploads one object. The body is buffered (hard-capped at 25 MiB) so the PUT carries
 * a Content-Length — chunked uploads are unreliable behind PHP-FPM/Nginx — and a
 * SHA-256 checksum so Nextcloud rejects a corrupted transfer.
 */
export async function putNextcloudObject(input: {
  key: string;
  body: ReadableStream<Uint8Array> | NodeJS.ReadableStream | Buffer | Uint8Array;
  contentType?: string;
}): Promise<NextcloudUploadResult> {
  const config = await readConfig();
  const keySegments = splitPath(input.key);
  if (keySegments.length === 0) throw new Error("Invalid storage path");
  assertSafeSegments(keySegments);

  const bytes = await toBuffer(input.body);
  if (bytes.byteLength > MAX_NEXTCLOUD_MEDIA_BYTES) throw new Error("Media exceeds the 25 MiB limit");
  const sha256 = createHash("sha256").update(bytes).digest("hex");

  const fullPath = [...config.baseFolder, ...keySegments];
  await ensureFolders(config, fullPath.slice(0, -1));

  const response = await fetch(davUrl(config, fullPath), {
    method: "PUT",
    headers: {
      Authorization: config.authorization,
      "Content-Type": input.contentType || "application/octet-stream",
      "Content-Length": String(bytes.byteLength),
      "OC-Checksum": `SHA256:${sha256}`,
    },
    body: new Uint8Array(bytes),
    signal: AbortSignal.timeout(120_000),
  });

  // 201 created · 204 overwritten
  if (response.status !== 201 && response.status !== 204) {
    const detail = (await response.text().catch(() => "")).slice(0, 500);
    throw new Error(
      `Nextcloud upload failed (HTTP ${response.status})${detail ? `: ${detail}` : ""}`,
    );
  }

  return {
    folder: await nextcloudFolderLabel(),
    key: input.key,
    size: bytes.byteLength,
    sha256,
    status: response.status,
  };
}

/**
 * Opens an object for streaming to a browser. The caller owns the Response body.
 * Range is forwarded so audio/video seeking keeps working.
 */
export async function getNextcloudObject(key: string, range?: string | null): Promise<Response> {
  const config = await readConfig();
  const segments = splitPath(key);
  if (segments.length === 0) throw new Error("Invalid storage path");
  assertSafeSegments(segments);

  return fetch(davUrl(config, [...config.baseFolder, ...segments]), {
    method: "GET",
    headers: {
      Authorization: config.authorization,
      ...(range ? { Range: range } : {}),
    },
    signal: AbortSignal.timeout(60_000),
  });
}

export async function deleteNextcloudObject(key: string): Promise<void> {
  const config = await readConfig();
  const segments = splitPath(key);
  if (segments.length === 0) throw new Error("Invalid storage path");
  assertSafeSegments(segments);

  const response = await fetch(davUrl(config, [...config.baseFolder, ...segments]), {
    method: "DELETE",
    headers: { Authorization: config.authorization },
    signal: AbortSignal.timeout(30_000),
  });
  if (response.status !== 204 && response.status !== 404) {
    throw new Error(`Nextcloud delete failed (HTTP ${response.status})`);
  }
}

/** Verifies reachability AND credentials (a bare HEAD on the host would not). */
export async function checkNextcloudConnection(): Promise<{ ok: boolean; detail: string }> {
  try {
    if (!(await nextcloudConfigured())) {
      return { ok: false, detail: "Nextcloud is not configured in Supabase settings" };
    }
    const config = await readConfig();
    const response = await fetch(`${davRoot(config)}/`, {
      method: "PROPFIND",
      headers: { Authorization: config.authorization, Depth: "0" },
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 207) return { ok: true, detail: "HTTP 207 · authenticated" };
    if (response.status === 401) {
      return { ok: false, detail: "HTTP 401 · invalid user or app password" };
    }
    return { ok: false, detail: `HTTP ${response.status}` };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : "Connection failed" };
  }
}
