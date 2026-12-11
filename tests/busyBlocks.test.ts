import { describe, expect, it } from "vitest";
import { busyBlockOnDate, isBusyCacheStale } from "@/lib/scheduling";

// America/Chicago is UTC-6 in December (CST).
describe("busyBlockOnDate", () => {
  it("keeps a same-day block as local minutes", () => {
    expect(
      busyBlockOnDate({ start_time: "2026-12-15T16:00:00Z", end_time: "2026-12-15T18:30:00Z" }, "2026-12-15"),
    ).toEqual({ startMinutes: 10 * 60, endMinutes: 12 * 60 + 30 });
  });

  it("blocks the whole middle day of a multi-day event", () => {
    const vacation = { start_time: "2026-12-14T15:00:00Z", end_time: "2026-12-17T23:00:00Z" };
    expect(busyBlockOnDate(vacation, "2026-12-14")).toEqual({ startMinutes: 9 * 60, endMinutes: 24 * 60 });
    expect(busyBlockOnDate(vacation, "2026-12-15")).toEqual({ startMinutes: 0, endMinutes: 24 * 60 });
    expect(busyBlockOnDate(vacation, "2026-12-17")).toEqual({ startMinutes: 0, endMinutes: 17 * 60 });
  });

  it("returns null for a day the block doesn't touch", () => {
    const block = { start_time: "2026-12-14T15:00:00Z", end_time: "2026-12-15T06:00:00Z" }; // ends at local midnight
    expect(busyBlockOnDate(block, "2026-12-15")).toBeNull();
    expect(busyBlockOnDate(block, "2026-12-13")).toBeNull();
    expect(busyBlockOnDate(block, "2026-12-14")).toEqual({ startMinutes: 9 * 60, endMinutes: 24 * 60 });
  });

  it("handles an all-day event (local midnight to midnight)", () => {
    expect(
      busyBlockOnDate({ start_time: "2026-12-20T06:00:00Z", end_time: "2026-12-21T06:00:00Z" }, "2026-12-20"),
    ).toEqual({ startMinutes: 0, endMinutes: 24 * 60 });
  });
});

describe("isBusyCacheStale", () => {
  const now = new Date("2026-12-15T12:00:00Z");
  it("is stale when never synced", () => {
    expect(isBusyCacheStale(null, now)).toBe(true);
  });
  it("is fresh within 10 minutes", () => {
    expect(isBusyCacheStale("2026-12-15T11:51:00Z", now)).toBe(false);
  });
  it("is stale after 10 minutes", () => {
    expect(isBusyCacheStale("2026-12-15T11:49:00Z", now)).toBe(true);
  });
});
