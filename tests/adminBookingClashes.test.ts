import { describe, it, expect } from "vitest";
import {
  findAdminBookingClashes,
  minutesToTime,
  type ClashBooking,
} from "@/lib/adminBookingClashes";
import { formatClockTime } from "@/lib/scheduling";

const now = new Date("2026-12-06T12:00:00Z");
const b = (
  id: string,
  start: number,
  end: number,
  status: ClashBooking["status"] = "confirmed",
  pendingExpiresAt: string | null = null,
): ClashBooking => ({
  id,
  clientName: "Client " + id,
  startMinutes: start,
  endMinutes: end,
  status,
  pendingExpiresAt,
});
const base = {
  startMinutes: 600,
  endMinutes: 660,
  hours: { startTime: "09:00:00", endTime: "17:00:00" } as {
    startTime: string;
    endTime: string;
  } | null,
  blockedTimes: [] as { startTime: string; endTime: string; reason: string | null }[],
  busyBlocks: [] as { startMinutes: number; endMinutes: number }[],
  bookings: [] as ClashBooking[],
  now,
};
const t = (m: number) => formatClockTime(minutesToTime(m));

describe("minutesToTime", () => {
  it("formats", () => expect(minutesToTime(570)).toBe("09:30"));
});

describe("findAdminBookingClashes", () => {
  it("reports overlapping confirmed booking", () => {
    const r = findAdminBookingClashes({ ...base, bookings: [b("1", 630, 690)] });
    expect(r.conflicts).toEqual([
      { bookingId: "1", clientName: "Client 1", timeRange: `${t(630)}–${t(690)}` },
    ]);
  });
  it("ignores touching edges", () => {
    const r = findAdminBookingClashes({
      ...base,
      bookings: [b("1", 540, 600), b("2", 660, 720)],
    });
    expect(r.conflicts).toEqual([]);
  });
  it("handles canceled and pending", () => {
    const run = (bk: ClashBooking) =>
      findAdminBookingClashes({ ...base, bookings: [bk] }).conflicts.length;
    expect(run(b("1", 630, 690, "canceled"))).toBe(0);
    expect(run(b("1", 630, 690, "pending", "2026-12-06T11:00:00Z"))).toBe(0);
    expect(run(b("1", 630, 690, "pending", "2026-12-06T13:00:00Z"))).toBe(1);
    expect(run(b("1", 630, 690, "pending", null))).toBe(1);
  });
  it("honors ignoreBookingId", () => {
    const r = findAdminBookingClashes({
      ...base,
      bookings: [b("1", 630, 690)],
      ignoreBookingId: "1",
    });
    expect(r.conflicts).toEqual([]);
  });
  it("warns when day closed", () => {
    const r = findAdminBookingClashes({ ...base, hours: null });
    expect(r.warnings).toEqual([
      { kind: "outside_hours", message: "This day is closed in your normal hours." },
    ]);
  });
  it("warns outside hours only when outside", () => {
    const out = findAdminBookingClashes({ ...base, startMinutes: 1020, endMinutes: 1080 });
    expect(out.warnings).toEqual([
      {
        kind: "outside_hours",
        message: `Outside your normal hours (${formatClockTime("09:00:00")}–${formatClockTime("17:00:00")}).`,
      },
    ]);
    expect(findAdminBookingClashes(base).warnings).toEqual([]);
  });
  it("warns on blocked time", () => {
    const mk = (reason: string | null) =>
      findAdminBookingClashes({
        ...base,
        blockedTimes: [{ startTime: "10:30:00", endTime: "11:00:00", reason }],
      }).warnings;
    const range = `${formatClockTime("10:30:00")}–${formatClockTime("11:00:00")}`;
    expect(mk("Dentist")).toEqual([
      { kind: "blocked_time", message: `Overlaps blocked time ${range} (Dentist).` },
    ]);
    expect(mk(null)[0].message).toBe(`Overlaps blocked time ${range}.`);
  });
  it("warns on google busy", () => {
    const r = findAdminBookingClashes({
      ...base,
      busyBlocks: [{ startMinutes: 630, endMinutes: 640 }],
    });
    expect(r.warnings).toEqual([
      {
        kind: "google_busy",
        message: `Overlaps a busy event on your Google Calendar (${t(630)}–${t(640)}).`,
      },
    ]);
  });
  it("orders all three warnings", () => {
    const r = findAdminBookingClashes({
      ...base,
      hours: { startTime: "11:00:00", endTime: "17:00:00" },
      blockedTimes: [{ startTime: "10:30:00", endTime: "11:00:00", reason: null }],
      busyBlocks: [{ startMinutes: 630, endMinutes: 640 }],
    });
    expect(r.warnings.map((w) => w.kind)).toEqual([
      "outside_hours",
      "blocked_time",
      "google_busy",
    ]);
  });
});
