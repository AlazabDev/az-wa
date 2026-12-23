import { describe, expect, it } from "vitest";
import { matchesNotifySecret, parseNextcloudNotification, readNextcloudNotification } from "./nextcloud-notify";

const now = 1_800_000_000_000;
const time = now / 1000;
const body = {
  event: { class: "OCP\\Files\\Events\\Node\\NodeCreatedEvent", node: { id: 11, path: "/admin/files/Work/private.pdf" } },
  user: { uid: "admin" }, time,
};

describe("Nextcloud notification webhook", () => {
  it("accepts exact header secret only", () => {
    expect(matchesNotifySecret("secret-current", "secret-current")).toBe(true);
    expect(matchesNotifySecret("secret-old", "secret-current")).toBe(false);
    expect(matchesNotifySecret(null, "secret-current")).toBe(false);
  });
  it("deduplicates event retries and does not forward private path", () => {
    const event = parseNextcloudNotification(body, "AzWA/media", now);
    expect(event).not.toBeNull();
    expect(event?.idempotencyKey).toBe(parseNextcloudNotification({ ...body, to: "arbitrary" }, "AzWA/media", now)?.idempotencyKey);
    expect(JSON.stringify(event)).not.toContain("private.pdf");
  });
  it("ignores archive paths, unsupported events and stale timestamps", () => {
    expect(parseNextcloudNotification({ ...body, event: { ...body.event, node: { id: 12, path: "/admin/files/AzWA/media/photo.jpg" } } }, "AzWA/media", now)).toBeNull();
    expect(parseNextcloudNotification({ ...body, event: { ...body.event, class: "unknown" } }, "AzWA/media", now)).toBeNull();
    expect(parseNextcloudNotification({ ...body, time: time - 86401 }, "AzWA/media", now)).toBeNull();
  });
  it("bounds request size and rejects invalid JSON", async () => {
    const make = (value: string) => new Request("https://example.com", { method: "POST", body: value });
    expect(await readNextcloudNotification(make(JSON.stringify(body)))).toEqual(body);
    await expect(readNextcloudNotification(make("x".repeat(65537)))).rejects.toThrow("payload_too_large");
    await expect(readNextcloudNotification(make("not json"))).rejects.toThrow();
  });
});
