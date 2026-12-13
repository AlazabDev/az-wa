import {
  getVerifiedImageMime,
  isSupportedWhatsAppMime,
  MAX_WHATSAPP_MEDIA_BYTES,
  readMediaResponse,
  sanitizeWhatsAppMediaFilename,
} from "./media-limits.ts";

Deno.test("WhatsApp archive filenames cannot escape their account folder", () => {
  if (sanitizeWhatsAppMediaFilename("../../outside.pdf") !== "outside.pdf") {
    throw new Error("Parent-directory segments were not removed");
  }
  if (sanitizeWhatsAppMediaFilename("..\\..\\outside.pdf") !== "outside.pdf") {
    throw new Error("Windows path segments were not removed");
  }
  if (sanitizeWhatsAppMediaFilename("../") !== "file") {
    throw new Error("An empty filename did not use the safe fallback");
  }
});

Deno.test("WhatsApp upload constraints reject unsupported types and oversized transfers", async () => {
  if (!isSupportedWhatsAppMime("image/jpeg") || isSupportedWhatsAppMime("image/svg+xml")) {
    throw new Error("The WhatsApp MIME allowlist did not enforce the expected types");
  }

  const response = new Response("x", {
    headers: { "content-length": String(MAX_WHATSAPP_MEDIA_BYTES + 1) },
  });
  try {
    await readMediaResponse(response);
  } catch (error) {
    if (error instanceof Error && error.message.includes("25 MiB limit")) return;
    throw error;
  }
  throw new Error("An oversized declared file was accepted");
});

Deno.test("finance image uploads use file signatures instead of trusting MIME labels", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
  if (getVerifiedImageMime(png, "image/png") !== "image/png") {
    throw new Error("A valid PNG signature was not recognized");
  }

  try {
    getVerifiedImageMime(png, "image/jpeg");
  } catch (error) {
    if (error instanceof Error && error.message.includes("does not match")) return;
    throw error;
  }
  throw new Error("A mismatched caller MIME label was accepted");
});

Deno.test("finance image uploads reject non-image and active SVG content", () => {
  try {
    getVerifiedImageMime(new TextEncoder().encode("<svg onload='alert(1)'>"), "image/svg+xml");
  } catch (error) {
    if (error instanceof Error && error.message.includes("not a supported image")) return;
    throw error;
  }
  throw new Error("Unsupported SVG content was accepted as an image");
});