import {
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