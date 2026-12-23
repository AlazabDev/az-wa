// Server-selected binary formats. Never infer allowed type from a filename.
const starts = (b: Uint8Array, signature: number[], offset = 0) =>
  b.length >= offset + signature.length && signature.every((v, i) => b[offset + i] === v);
const ascii = (b: Uint8Array, value: string, offset = 0) =>
  starts(b, Array.from(value, c => c.charCodeAt(0)), offset);

export function detectImageMime(bytes: Uint8Array): string | null {
  if (starts(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts(bytes, [137, 80, 78, 71, 13, 10, 26, 10])) return "image/png";
  if (ascii(bytes, "GIF87a") || ascii(bytes, "GIF89a")) return "image/gif";
  if (ascii(bytes, "RIFF") && ascii(bytes, "WEBP", 8)) return "image/webp";
  if (ascii(bytes, "BM") && bytes.length >= 14) return "image/bmp";
  if (starts(bytes, [0x49, 0x49, 0x2a, 0]) || starts(bytes, [0x4d, 0x4d, 0, 0x2a])) return "image/tiff";
  if (ascii(bytes, "ftyp", 4)) {
    const brand = String.fromCharCode(...bytes.slice(8, 12));
    if (["heic", "heix", "hevc", "hevx"].includes(brand)) return "image/heic";
    if (["mif1", "msf1"].includes(brand)) return "image/heif";
  }
  return null;
}

export function validateImageMime(bytes: Uint8Array, declared: string): string {
  const mime = declared.split(";")[0].trim().toLowerCase().replace(/^image\/jpg$/, "image/jpeg");
  const actual = detectImageMime(bytes);
  if (!actual || actual !== mime) throw new Error("Image bytes do not match a supported MIME type");
  return actual;
}

export function fileMatchesMime(bytes: Uint8Array, mime: string): boolean {
  if (mime.startsWith("image/")) {
    try { validateImageMime(bytes, mime); return true; } catch { return false; }
  }
  switch (mime) {
    case "application/pdf": return ascii(bytes, "%PDF-");
    case "application/msword": case "application/vnd.ms-excel": case "application/vnd.ms-powerpoint":
      return starts(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    case "application/zip":
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
    case "application/vnd.openxmlformats-officedocument.presentationml.presentation":
      return starts(bytes, [0x50, 0x4b, 0x03, 0x04]) || starts(bytes, [0x50, 0x4b, 0x05, 0x06]);
    case "audio/ogg": return ascii(bytes, "OggS");
    case "audio/mpeg": return ascii(bytes, "ID3") || (bytes.length > 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
    case "audio/aac": return bytes.length > 2 && bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0;
    case "audio/amr": return ascii(bytes, "#!AMR");
    case "audio/wav": return ascii(bytes, "RIFF") && ascii(bytes, "WAVE", 8);
    case "audio/mp4": case "video/mp4": case "video/3gpp": case "video/quicktime":
      return ascii(bytes, "ftyp", 4) && !detectImageMime(bytes);
    case "audio/webm": case "video/webm": return starts(bytes, [0x1a, 0x45, 0xdf, 0xa3]);
    case "video/mpeg": return starts(bytes, [0x00, 0x00, 0x01, 0xba]) || starts(bytes, [0x00, 0x00, 0x01, 0xb3]);
    case "application/x-rar-compressed": case "application/vnd.rar": return ascii(bytes, "Rar!");
    case "application/x-7z-compressed": return starts(bytes, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]);
    // Do not permit scriptable or unknown text/signatureless formats via generic archive upload.
    default: return false;
  }
}
