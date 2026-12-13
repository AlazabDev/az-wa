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

function hasAscii(bytes: Uint8Array, offset: number, value: string): boolean {
  if (bytes.length < offset + value.length) return false;
  for (let index = 0; index < value.length; index += 1) {
    if (bytes[offset + index] !== value.charCodeAt(index)) return false;
  }
  return true;
}

export function detectImageMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, index) => bytes[index] === value)
  ) {
    return "image/png";
  }
  if (hasAscii(bytes, 0, "GIF87a") || hasAscii(bytes, 0, "GIF89a")) return "image/gif";
  if (hasAscii(bytes, 0, "RIFF") && hasAscii(bytes, 8, "WEBP")) return "image/webp";
  if (hasAscii(bytes, 0, "BM")) return "image/bmp";
  if (hasAscii(bytes, 0, "II*\0") || hasAscii(bytes, 0, "MM\0*")) return "image/tiff";

  if (hasAscii(bytes, 4, "ftyp") && bytes.length >= 12) {
    const heicBrands = ["heic", "heix", "hevc", "hevx"];
    if (heicBrands.some((brand) => hasAscii(bytes, 8, brand))) return "image/heic";
    if (hasAscii(bytes, 8, "mif1") || hasAscii(bytes, 8, "msf1")) return "image/heif";
  }
  return null;
}

export function getVerifiedImageMime(bytes: Uint8Array, claimedMime: unknown): string {
  const detectedMime = detectImageMime(bytes);
  if (!detectedMime) throw new Error("File content is not a supported image");

  if (claimedMime !== undefined && claimedMime !== null) {
    if (typeof claimedMime !== "string") throw new Error("Image MIME type must be a string");
    const normalizedClaim = claimedMime.split(";")[0]?.trim().toLowerCase();
    const normalizedMime = normalizedClaim === "image/jpg" ? "image/jpeg" : normalizedClaim;
    if (normalizedMime !== detectedMime) {
      throw new Error("Image content does not match the declared MIME type");
    }
  }
  return detectedMime;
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