import { hoursFromSchedules, type AvailabilitySchedule } from "@/lib/schedules";

export type { AvailabilitySchedule } from "@/lib/schedules";

export const BUSINESS_TIME_ZONE = "America/Chicago";
export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type AvailabilityOverride = {
  date: string; // "YYYY-MM-DD"
  startTime: string | null;
  endTime: string | null;
  isClosed: boolean;
};

export type ResolvedHours = { startTime: string; endTime: string } | null;

// date is "YYYY-MM-DD" in the business timezone.
// A day change (override) wins; otherwise the recurring schedules decide.
export function resolveHoursForDate(
  date: string,
  schedules: AvailabilitySchedule[],
  overrides: AvailabilityOverride[],
): ResolvedHours {
  const override = overrides.find((o) => o.date === date);
  if (override) {
    if (override.isClosed) return null;
    if (!override.startTime || !override.endTime) return null;
    return { startTime: override.startTime, endTime: override.endTime };
  }
  return hoursFromSchedules(date, schedules);
}

type Span = { start: number; end: number }; // minutes since local midnight

function timeToMinutes(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}

function overlaps(a: Span, b: Span): boolean {
  return a.start < b.end && b.start < a.end;
}

export type TimeSlot = { startTime: string; endTime: string }; // "HH:MM"

export type ExistingBooking = {
  startMinutes: number; // minutes since local midnight on the target date
  endMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
};

export type BlockedTime = { startTime: string; endTime: string };
export type BusyBlock = { startMinutes: number; endMinutes: number };

export type SchedulingLimits = {
  minNoticeHours: number;
  maxAdvanceDays: number;
  dailyCap: number | null;
  startTimeIntervalMinutes: number;
};

export function computeOpenSlots(params: {
  date: string; // "YYYY-MM-DD"
  now: Date;
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  schedules: AvailabilitySchedule[];
  overrides: AvailabilityOverride[];
  blockedTimes: BlockedTime[];
  existingBookings: ExistingBooking[];
  busyBlocks: BusyBlock[];
  confirmedBookingsCountForDay: number;
  limits: SchedulingLimits;
}): TimeSlot[] {
  const window = resolveHoursForDate(params.date, params.schedules, params.overrides);
  if (!window) return [];

  if (params.limits.dailyCap !== null && params.confirmedBookingsCountForDay >= params.limits.dailyCap) {
    return [];
  }

  const windowStart = timeToMinutes(window.startTime);
  const windowEnd = timeToMinutes(window.endTime);
  const step = params.limits.startTimeIntervalMinutes;

  const blockedSpans: Span[] = params.blockedTimes.map((b) => ({
    start: timeToMinutes(b.startTime),
    end: timeToMinutes(b.endTime),
  }));
  const busySpans: Span[] = params.busyBlocks.map((b) => ({
    start: b.startMinutes,
    end: b.endMinutes,
  }));
  const bookingSpans: Span[] = params.existingBookings.map((b) => ({
    start: b.startMinutes - b.bufferBeforeMinutes,
    end: b.endMinutes + b.bufferAfterMinutes,
  }));

  const nowLocal = toBusinessLocalParts(params.now);
  const minNoticeMinutes = params.limits.minNoticeHours * 60;
  const maxAdvanceMinutes = params.limits.maxAdvanceDays * 24 * 60;
  const minutesFromNowToStartOfDate = minutesBetween(nowLocal, params.date);

  const slots: TimeSlot[] = [];
  for (let start = windowStart; start + params.durationMinutes <= windowEnd; start += step) {
    const end = start + params.durationMinutes;
    const occupied: Span = {
      start: start - params.bufferBeforeMinutes,
      end: end + params.bufferAfterMinutes,
    };

    if (blockedSpans.some((s) => overlaps(occupied, s))) continue;
    if (busySpans.some((s) => overlaps(occupied, s))) continue;
    if (bookingSpans.some((s) => overlaps(occupied, s))) continue;

    const minutesFromNow = minutesFromNowToStartOfDate + start;
    if (minutesFromNow < minNoticeMinutes) continue;
    if (minutesFromNow > maxAdvanceMinutes) continue;

    slots.push({
      startTime: minutesToTime(start),
      endTime: minutesToTime(end),
    });
  }

  return slots;
}

function minutesToTime(minutes: number): string {
  const h = Math.floor(minutes / 60)
    .toString()
    .padStart(2, "0");
  const m = (minutes % 60).toString().padStart(2, "0");
  return `${h}:${m}`;
}

function toBusinessLocalParts(date: Date): { date: string; minutes: number } {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(date).map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

// Minutes from "now" (business-local) to the start of `targetDate` at
// local midnight — can be negative if targetDate is today or in the past.
function minutesBetween(now: { date: string; minutes: number }, targetDate: string): number {
  const nowDate = new Date(`${now.date}T00:00:00Z`);
  const target = new Date(`${targetDate}T00:00:00Z`);
  const dayDiffMinutes = Math.round((target.getTime() - nowDate.getTime()) / 60000);
  return dayDiffMinutes - now.minutes;
}

export function formatSlotForDisplay(
  date: string,
  time: string,
  timeZone: string,
): string {
  const utcGuess = new Date(`${date}T${time}:00Z`);
  // The business-local wall-clock time interpreted in BUSINESS_TIME_ZONE,
  // then rendered in the caller's timeZone.
  const businessOffsetMs = getTimeZoneOffsetMs(utcGuess, BUSINESS_TIME_ZONE);
  const actualUtc = new Date(utcGuess.getTime() - businessOffsetMs);
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(actualUtc);
}

// The UTC instants that bound a business-local calendar day (e.g. "2026-08-11"
// means 00:00 through 24:00 America/Chicago, not UTC). Callers filtering
// timestamptz columns by "this business day" must use these bounds, not
// `${date}T00:00:00Z`/`${date}T23:59:59Z` literals — the latter is the wrong
// window whenever the business timezone isn't UTC, and additionally has an
// off-by-one gap in the last second of the day.
export function businessDayUtcBounds(date: string): { startUtc: string; endUtc: string } {
  const anchor = new Date(`${date}T00:00:00Z`);
  const offsetMs = getTimeZoneOffsetMs(anchor, BUSINESS_TIME_ZONE);
  const startUtc = new Date(anchor.getTime() - offsetMs);
  const endUtc = new Date(startUtc.getTime() + 24 * 60 * 60 * 1000);
  return { startUtc: startUtc.toISOString(), endUtc: endUtc.toISOString() };
}

// The inverse direction from businessDayUtcBounds: given a UTC ISO instant
// (e.g. a `timestamptz` column value like `bookings.start_time`), returns
// the "YYYY-MM-DD" business-local calendar date it falls on. Plain
// `.slice(0, 10)` on the ISO string gives the *UTC* date instead, which is
// wrong whenever the business-local time is late enough to cross into the
// next UTC day (e.g. a 7pm America/Chicago booking is already the next day
// in UTC) — callers broadcasting or displaying "which day is this booking
// on" must use this, not a raw slice.
export function utcIsoToBusinessDate(utcIso: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: BUSINESS_TIME_ZONE }).format(
    new Date(utcIso),
  );
}

// The "HH:MM" business-local clock time a UTC instant falls on (what an
// <input type="time"> needs when editing an existing booking).
export function utcIsoToBusinessTime(utcIso: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: BUSINESS_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(utcIso));
}

function getTimeZoneOffsetMs(date: Date, timeZone: string): number {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(date).map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return asUtc - date.getTime();
}

// Anchored with "Z" so this parses as a UTC instant regardless of the
// host process's own timezone. Without the "Z", `new Date(...)` parses
// the string as local time in the *host's* timezone, which happens to
// produce the right answer when the process's TZ is UTC (true on
// Vercel/Lambda by default) but silently shifts every booking's stored
// time by the business-timezone offset — doubled — whenever the host
// isn't UTC (e.g. `next dev` on a laptop set to America/Chicago).
export function businessLocalToUtcIso(date: string, time: string): string {
  const naive = new Date(`${date}T${time}:00Z`);
  const offsetMs = getTimeZoneOffsetMs(naive, BUSINESS_TIME_ZONE);
  return new Date(naive.getTime() - offsetMs).toISOString();
}

export function addMinutesToTime(time: string, minutes: number): string {
  const [h, m] = time.split(":").map(Number);
  const total = h * 60 + m + minutes;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

// "HH:MM" or "HH:MM:SS" (Postgres time) -> "9:00am" for admin display.
export function formatClockTime(time: string): string {
  const [hoursStr, minutesStr] = time.split(":");
  const hours24 = Number(hoursStr);
  const period = hours24 >= 12 ? "pm" : "am";
  const hours12 = hours24 % 12 || 12;
  return `${hours12}:${minutesStr}${period}`;
}

export function daysInMonth(year: number, month: number): string[] {
  const days: string[] = [];
  const date = new Date(year, month - 1, 1);
  while (date.getMonth() === month - 1) {
    days.push(
      `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
        date.getDate(),
      ).padStart(2, "0")}`,
    );
    date.setDate(date.getDate() + 1);
  }
  return days;
}

// The part of a Google busy block that falls on one business-local date, as
// minutes since local midnight (end may be 1440). A multi-day event (a trip,
// a vacation) blocks every day it covers, not just the day it starts on.
// Returns null when the block doesn't touch the date.
export function busyBlockOnDate(
  block: { start_time: string; end_time: string },
  date: string,
): BusyBlock | null {
  const startDate = utcIsoToBusinessDate(block.start_time);
  const endDate = utcIsoToBusinessDate(block.end_time);
  if (startDate > date || endDate < date) return null;
  const startMinutes = startDate < date ? 0 : timeToMinutes(utcIsoToBusinessTime(block.start_time));
  const endMinutes = endDate > date ? 24 * 60 : timeToMinutes(utcIsoToBusinessTime(block.end_time));
  return endMinutes > startMinutes ? { startMinutes, endMinutes } : null;
}

// How old the Google busy-block cache may get before a booking-page read
// refreshes it. Scheduled syncs on GitHub Actions run hours apart in
// practice, so availability reads refresh the cache themselves.
export const BUSY_CACHE_MAX_AGE_MS = 10 * 60 * 1000;

export function isBusyCacheStale(lastSyncedAt: string | null, now: Date = new Date()): boolean {
  if (!lastSyncedAt) return true;
  return now.getTime() - Date.parse(lastSyncedAt) > BUSY_CACHE_MAX_AGE_MS;
}
