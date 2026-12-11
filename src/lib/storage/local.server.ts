import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createWriteStream } from "node:fs";

export const LOCAL_PROVIDER = "local";
export const MAX_LOCAL_MEDIA_BYTES = 25 * 1024 * 1024;

// Legacy local-disk media (read-only for existing files). The directory comes from Supabase.
async function storageRoot(): Promise<string> {
  const { getSetting } = await import("@/lib/config.server");
  return path.resolve((await getSetting("LOCAL_STORAGE_DIR")) ?? "./storage/media");
}

/**
 * توليد رمز عام عشوائي فريد وغير قابل للتخمين بطول 48 حرفاً ست عشرياً
 */
export function newPublicToken(): string {
  return crypto.randomBytes(24).toString("hex");
}

/**
 * بناء الرابط العام الدائم للملف
 */
export async function publicFileUrl(token: string): Promise<string> {
  const { getSetting } = await import("@/lib/config.server");
  const baseUrl = (await getSetting("PUBLIC_APP_URL")) ?? "https://wa.alazab.com";
  return `${baseUrl.replace(/\/$/, "")}/api/public/files/${token}`;
}

/**
 * حماية المسار من هجمات Path Traversal والتأكد من بقائه داخل مجلد التخزين
 */
async function resolveSafePath(key: string): Promise<string> {
  const root = await storageRoot();
  const normalized = path.normalize(key).replace(/^(\.\.[/\\])+/, "");
  const fullPath = path.resolve(root, normalized);
  // Require the separator so a sibling like "media-old" cannot pass the prefix check.
  if (!fullPath.startsWith(root + path.sep)) {
    throw new Error("Invalid storage path traversal");
  }
  return fullPath;
}

/**
 * حفظ تدفق الملف (Buffer أو Stream من Meta) داخل مجلد التخزين المحلي
 */
export async function putLocalObject({
  key,
  body,
}: {
  key: string;
  body: ReadableStream | NodeJS.ReadableStream | Buffer | Uint8Array;
}): Promise<{ key: string; size: number }> {
  const fullPath = await resolveSafePath(key);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });

  if (Buffer.isBuffer(body) || body instanceof Uint8Array) {
    if (body.byteLength > MAX_LOCAL_MEDIA_BYTES) {
      throw new Error("Media exceeds the 25 MiB limit");
    }
    await fs.writeFile(fullPath, body);
    return { key, size: body.byteLength };
  }

  // معالجة Streams القادمة من Fetch الخاص بميتا
  const nodeStream =
    "getReader" in (body as any)
      ? Readable.fromWeb(body as import("node:stream/web").ReadableStream)
      : (body as NodeJS.ReadableStream);

  let size = 0;
  const sizeLimit = new Transform({
    transform(chunk, _encoding, callback) {
      const chunkSize = Buffer.isBuffer(chunk)
        ? chunk.byteLength
        : chunk instanceof Uint8Array
          ? chunk.byteLength
          : Buffer.byteLength(String(chunk));
      size += chunkSize;
      if (size > MAX_LOCAL_MEDIA_BYTES) {
        callback(new Error("Media exceeds the 25 MiB limit"));
        return;
      }
      callback(null, chunk);
    },
  });
  const writeStream = createWriteStream(fullPath);
  try {
    await pipeline(nodeStream, sizeLimit, writeStream);
    return { key, size };
  } catch (error) {
    await fs.unlink(fullPath).catch(() => undefined);
    throw error;
  }
}

/**
 * قراءة الملف كـ Buffer لتقديمه عند زيارة الرابط العام
 */
export async function readLocalObject(key: string): Promise<Buffer> {
  const fullPath = await resolveSafePath(key);
  return await fs.readFile(fullPath);
}

/**
 * حذف الملف من القرص المحلي
 */
export async function deleteLocalObject(key: string): Promise<void> {
  try {
    const fullPath = await resolveSafePath(key);
    await fs.unlink(fullPath);
  } catch (err: any) {
    if (err?.code !== "ENOENT") throw err;
  }
}
