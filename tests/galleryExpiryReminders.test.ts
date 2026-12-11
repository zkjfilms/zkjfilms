import { describe, expect, it } from "vitest";
import { galleryNeedsExpiryReminder } from "@/lib/galleryExpiryReminders";

const now = new Date("2026-12-11T12:00:00Z");
const base = {
  expires_at: "2026-12-16T05:59:00Z", // ~5 days out
  archived_at: null,
  client_email: "client@example.com",
  credentials_sent_at: "2026-11-20T12:00:00Z",
  expiry_reminder_sent_at: null,
};

describe("galleryNeedsExpiryReminder", () => {
  it("reminds within a week of expiry", () => {
    expect(galleryNeedsExpiryReminder(base, now)).toBe(true);
  });
  it("skips galleries expiring later than a week", () => {
    expect(galleryNeedsExpiryReminder({ ...base, expires_at: "2026-12-25T05:59:00Z" }, now)).toBe(false);
  });
  it("skips expired, archived, no-email, never-sent and already-reminded galleries", () => {
    expect(galleryNeedsExpiryReminder({ ...base, expires_at: "2026-12-10T05:59:00Z" }, now)).toBe(false);
    expect(galleryNeedsExpiryReminder({ ...base, archived_at: "2026-12-01T00:00:00Z" }, now)).toBe(false);
    expect(galleryNeedsExpiryReminder({ ...base, client_email: null }, now)).toBe(false);
    expect(galleryNeedsExpiryReminder({ ...base, credentials_sent_at: null }, now)).toBe(false);
    expect(galleryNeedsExpiryReminder({ ...base, expiry_reminder_sent_at: "2026-12-09T00:00:00Z" }, now)).toBe(false);
  });
  it("waits two days after the gallery-ready email", () => {
    expect(galleryNeedsExpiryReminder({ ...base, credentials_sent_at: "2026-12-10T12:00:00Z" }, now)).toBe(false);
  });
});
