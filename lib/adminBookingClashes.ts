import { formatClockTime } from "./scheduling";

export type ClashBooking = {
  id: string;
  clientName: string;
  startMinutes: number;
  endMinutes: number;
  status: "pending" | "confirmed" | "canceled";
  pendingExpiresAt: string | null;
};
export type ClashWarning = {
  kind: "outside_hours" | "blocked_time" | "google_busy";
  message: string;
};
export type ClashConflict = {
  bookingId: string;
  clientName: string;
  timeRange: string;
};

function timeToMinutes(time: string): number {
  const [h, m] = time.split(":");
  return Number(h) * 60 + Number(m);
}

export function minutesToTime(m: number): string {
  const h = Math.floor(m / 60);
  const min = m % 60;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

function range(start: number, end: number): string {
  return `${formatClockTime(minutesToTime(start))}–${formatClockTime(minutesToTime(end))}`;
}

function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number) {
  return aStart < bEnd && bStart < aEnd;
}

export function findAdminBookingClashes(p: {
  startMinutes: number;
  endMinutes: number;
  hours: { startTime: string; endTime: string } | null;
  blockedTimes: { startTime: string; endTime: string; reason: string | null }[];
  busyBlocks: { startMinutes: number; endMinutes: number }[];
  bookings: ClashBooking[];
  ignoreBookingId?: string;
  now: Date;
}): { conflicts: ClashConflict[]; warnings: ClashWarning[] } {
  const conflicts: ClashConflict[] = [];
  const warnings: ClashWarning[] = [];

  for (const b of p.bookings) {
    if (b.id === p.ignoreBookingId) continue;
    const blocks =
      b.status === "confirmed" ||
      (b.status === "pending" &&
        (b.pendingExpiresAt === null || new Date(b.pendingExpiresAt) > p.now));
    if (!blocks) continue;
    if (overlaps(p.startMinutes, p.endMinutes, b.startMinutes, b.endMinutes)) {
      conflicts.push({
        bookingId: b.id,
        clientName: b.clientName,
        timeRange: range(b.startMinutes, b.endMinutes),
      });
    }
  }

  if (p.hours === null) {
    warnings.push({
      kind: "outside_hours",
      message: "This day is closed in your normal hours.",
    });
  } else {
    const hs = timeToMinutes(p.hours.startTime);
    const he = timeToMinutes(p.hours.endTime);
    if (p.startMinutes < hs || p.endMinutes > he) {
      warnings.push({
        kind: "outside_hours",
        message: `Outside your normal hours (${formatClockTime(p.hours.startTime)}–${formatClockTime(p.hours.endTime)}).`,
      });
    }
  }

  for (const t of p.blockedTimes) {
    if (
      overlaps(
        p.startMinutes,
        p.endMinutes,
        timeToMinutes(t.startTime),
        timeToMinutes(t.endTime),
      )
    ) {
      warnings.push({
        kind: "blocked_time",
        message: `Overlaps blocked time ${formatClockTime(t.startTime)}–${formatClockTime(t.endTime)}${t.reason ? ` (${t.reason})` : ""}.`,
      });
    }
  }

  for (const b of p.busyBlocks) {
    if (overlaps(p.startMinutes, p.endMinutes, b.startMinutes, b.endMinutes)) {
      warnings.push({
        kind: "google_busy",
        message: `Overlaps a busy event on your Google Calendar (${range(b.startMinutes, b.endMinutes)}).`,
      });
    }
  }

  return { conflicts, warnings };
}
