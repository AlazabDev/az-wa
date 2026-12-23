import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { isIP } from "node:net";
import { isPrivateOrReservedIp } from "./ssrf";
import { buildSignatureHeader } from "./sign";

export async function resolveWebhookTarget(raw: string) {
  if (typeof raw !== "string" || raw.length > 2048) throw new Error("Invalid webhook URL");
  const url = new URL(raw);
  const host = url.hostname.replace(/\.$/, "");
  if (url.protocol !== "https:" || url.username || url.password || url.hash ||
      (url.port && url.port !== "443") || isIP(host.replace(/^\[|\]$/g, "")) ||
      !host.includes(".") || /\.(local|internal|localhost)$/i.test(host)) {
    throw new Error("Webhook requires a public HTTPS hostname on port 443");
  }
  const addresses = await lookup(host, { all: true });
  const address = addresses.find((row) => row.family === 4);
  if (!address || addresses.some((row) => isPrivateOrReservedIp(row.address))) {
    throw new Error("Webhook target must resolve to public addresses including IPv4");
  }
  return { url, host, address: address.address };
}

export async function sendSignedWebhook(input: {
  url: string; secret: string; deliveryId: string; eventType: string; payload: unknown;
}): Promise<number> {
  const { url, host, address } = await resolveWebhookTarget(input.url);
  const body = JSON.stringify(input.payload);
  const signature = buildSignatureHeader(body, input.secret, Math.floor(Date.now() / 1000));
  return new Promise((resolve, reject) => {
    // Connect to the validated address directly. TLS still verifies the original
    // hostname; no second DNS resolution and no redirect following.
    const req = request({
      protocol: "https:", hostname: address, port: 443, servername: host,
      path: url.pathname + url.search, method: "POST", agent: false,
      rejectUnauthorized: true,
      headers: {
        Host: url.host, "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body),
        "X-AZWA-Signature": signature,
        "X-AZWA-Delivery-ID": input.deliveryId,
        "X-AZWA-Event": input.eventType,
      },
    }, (res) => {
      const status = res.statusCode ?? 0;
      clearTimeout(timer);
      res.on("error", () => {});
      res.destroy(); // The remote body is not stored or exposed.
      resolve(status);
    });
    const timer = setTimeout(() => req.destroy(new Error("Webhook request timed out")), 10000);
    req.on("error", (error) => { clearTimeout(timer); reject(error); });
    req.end(body);
  });
}
