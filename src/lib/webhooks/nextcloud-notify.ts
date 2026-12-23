import { createHash, timingSafeEqual } from "node:crypto";

const FILE_EVENTS = {
  "OCP\\Files\\Events\\Node\\NodeCreatedEvent": "إنشاء ملف أو مجلد",
  "OCP\\Files\\Events\\Node\\NodeWrittenEvent": "تحديث ملف",
  "OCP\\Files\\Events\\Node\\NodeDeletedEvent": "حذف ملف أو مجلد",
  "OCP\\Files\\Events\\Node\\NodeRenamedEvent": "إعادة تسمية ملف أو مجلد",
} as const;

export const NEXTCLOUD_NOTIFY_MAX_BYTES = 64 * 1024;
export const NEXTCLOUD_NOTIFICATION_TEMPLATE = "azcloud_notification";
export const NEXTCLOUD_NOTIFICATION_PATH = "/api/public/notify/nextcloud";

export function matchesNotifySecret(provided: string | null, expected: string): boolean {
  if (!provided || !expected || provided.length > 512) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(provided), digest(expected));
}

type JsonObject = Record<string, unknown>;
function object(value: unknown): JsonObject | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : null;
}

export function parseNextcloudNotification(value: unknown, archiveFolder: string, now = Date.now()) {
  const envelope = object(value);
  const event = object(envelope?.["event"]);
  const timestamp = envelope?.["time"];
  if (!event || typeof event["class"] !== "string" || typeof timestamp !== "number" ||
    !Number.isSafeInteger(timestamp) || timestamp > Math.floor(now / 1000) + 300 ||
    timestamp < Math.floor(now / 1000) - 86400) return null;
  const eventClass = event["class"] as keyof typeof FILE_EVENTS;
  if (!Object.hasOwn(FILE_EVENTS, eventClass)) return null;
  const nodes = [object(event["node"]), object(event["source"]), object(event["target"])].filter(Boolean);
  const paths = nodes.map((node) => node?.["path"]).filter((path): path is string => typeof path === "string" && path.length <= 4096);
  if (!paths.length) return null;
  const folder = archiveFolder.split("/").map((part) => part.trim()).filter(Boolean).join("/");
  const isArchive = (path: string) => {
    const marker = "/files/";
    const index = path.indexOf(marker);
    if (index < 0) return true;
    const relative = path.slice(index + marker.length).replace(/^\/+|\/+$/g, "");
    return !folder || relative === folder || relative.startsWith(folder + "/") || folder.startsWith(relative + "/");
  };
  // Prevent our own WhatsApp media archive creating a notification loop.
  if (paths.some(isArchive)) return null;
  const user = object(envelope?.["user"]);
  const canonical = JSON.stringify([eventClass, timestamp,
    typeof user?.["uid"] === "string" ? user["uid"] : null, nodes.map((node) => [node?.["id"] ?? null, node?.["path"] ?? null])]);
  const idempotencyKey = "nextcloud:" + createHash("sha256").update(canonical).digest("hex");
  return {
    kind: FILE_EVENTS[eventClass],
    // No raw payload, file paths, file names or actor identifiers sent to WhatsApp.
    detail: "تم تسجيل حدث في ملفات منصة العزب. راجع Nextcloud للاطلاع على التفاصيل.",
    date: new Date(timestamp * 1000).toISOString().slice(0, 10),
    idempotencyKey,
  };
}

export async function readNextcloudNotification(request: Request): Promise<unknown> {
  const length = Number(request.headers.get("content-length"));
  if (length > NEXTCLOUD_NOTIFY_MAX_BYTES) throw new Error("payload_too_large");
  if (!request.body) throw new Error("invalid_json");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > NEXTCLOUD_NOTIFY_MAX_BYTES) {
        await reader.cancel();
        throw new Error("payload_too_large");
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
