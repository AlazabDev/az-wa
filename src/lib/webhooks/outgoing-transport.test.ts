import { describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";

const mocks = vi.hoisted(() => ({ lookup: vi.fn(), request: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup: mocks.lookup }));
vi.mock("node:https", () => ({ request: mocks.request }));

import { resolveWebhookTarget, sendSignedWebhook } from "./outgoing-transport.server";
import { verifySignatureHeader } from "./sign";

describe("outgoing webhook transport", () => {
  it("rejects unsafe target syntax without making a DNS request", async () => {
    mocks.lookup.mockClear();
    for (const url of ["http://example.com", "https://127.0.0.1", "https://[::1]",
      "https://example.com:8443", "https://user@example.com", "https://host.internal"]) {
      await expect(resolveWebhookTarget(url)).rejects.toThrow();
    }
    expect(mocks.lookup).not.toHaveBeenCalled();
  });

  it("rejects mixed public and private DNS results", async () => {
    mocks.lookup.mockResolvedValue([{ address: "8.8.8.8", family: 4 }, { address: "10.0.0.1", family: 4 }]);
    await expect(resolveWebhookTarget("https://example.com")).rejects.toThrow();
  });

  it("pins the checked IP, preserves TLS identity, signs the body, and does not follow redirects", async () => {
    mocks.lookup.mockResolvedValue([{ address: "8.8.8.8", family: 4 }]);
    const secret = "example-test-signing-key-not-a-real-secret";
    mocks.request.mockImplementation((options, callback) => {
      expect(options.hostname).toBe("8.8.8.8");
      expect(options.servername).toBe("example.com");
      expect(options.rejectUnauthorized).toBe(true);
      const req = new EventEmitter() as EventEmitter & { end: (body: string) => void };
      req.end = (body: string) => {
        expect(verifySignatureHeader(options.headers["X-AZWA-Signature"], body, secret,
          Math.floor(Date.now() / 1000))).toBe(true);
        const res = Object.assign(new EventEmitter(), { statusCode: 302, destroy: vi.fn() });
        callback(res);
      };
      return req;
    });
    await expect(sendSignedWebhook({ url: "https://example.com/receiver", secret,
      deliveryId: "test-id", eventType: "webhook.test", payload: { test: true } })).resolves.toBe(302);
    expect(mocks.request).toHaveBeenCalledTimes(1);
  });
});
