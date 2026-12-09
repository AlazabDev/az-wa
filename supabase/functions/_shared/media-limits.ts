export const MAX_WHATSAPP_MEDIA_BYTES = 25 * 1024 * 1024;

const LIMIT_MESSAGE = "WhatsApp media exceeds the 25 MiB limit";
const SUPPORTED_WHATSAPP_MIME_TYPES = new Set([
  "image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif", "image/bmp",
  "image/tiff", "image/heic", "image/heif", "video/mp4", "video/3gpp",
  "video/quicktime", "video/mpeg", "video/webm", "audio/ogg", "audio/mpeg",
  "audio/mp4", "audio/amr", "audio/aac", "audio/wav", "audio/webm", "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "text/plain", "text/csv", "application/json", "application/xml", "text/xml",
  "application/zip", "application/x-rar-compressed", "application/vnd.rar",
  "application/x-7z-compressed",
]);

export function isSupportedWhatsAppMime(mime: unknown): mime is string {
  if (typeof mime !== "string") return false;
  return SUPPORTED_WHATSAPP_MIME_TYPES.has(mime.split(";")[0]?.trim().toLowerCase() ?? "");
}

export function sanitizeWhatsAppMediaFilename(value: unknown): string {
  if (typeof value !== "string") return "file";
  const leaf = value.normalize("NFKC").split(/[\\/]/).pop() ?? "";
  const safe = leaf
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[^A-Za-z0-9._-]/g, "_")
    .replace(/\.{2,}/g, ".")
    .replace(/^\.+/, "")
    .slice(0, 120);
  return safe || "file";
}

export async function readMediaResponse(response: Response): Promise<Uint8Array> {
  const contentLength = response.headers.get("content-length");
  if (contentLength !== null) {
    const declaredLength = Number(contentLength);
    if (!Number.isFinite(declaredLength) || declaredLength < 0) {
      throw new Error("WhatsApp media has an invalid content length");
    }
    if (declaredLength > MAX_WHATSAPP_MEDIA_BYTES) throw new Error(LIMIT_MESSAGE);
  }

  if (!response.body) throw new Error("WhatsApp media response has no body");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_WHATSAPP_MEDIA_BYTES) {
        await reader.cancel();
        throw new Error(LIMIT_MESSAGE);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}