// Recurring availability schedules — pure date logic, no I/O.
//
// A schedule opens a set of weekdays at fixed hours, repeating every N
// weeks. The cycle is counted in 7-day periods from `anchorDate` (the first
// day of an open block, e.g. the Friday of an open Fri–Sun weekend), so a
// block that crosses Sunday stays in one period — counting by calendar
// weeks would split Fri/Sat from Sun.
//
// All dates are "YYYY-MM-DD" business-local calendar dates. Arithmetic is
// done on UTC day numbers so DST never shifts a day.

export type AvailabilitySchedule = {
  id?: string;
  name: string;
  daysOfWeek: number[]; // 0-6, Sunday-Saturday
  startTime: string; // "HH:MM" or "HH:MM:SS"
  endTime: string;
  everyNWeeks: number; // 1 = weekly, 2 = every other week, ...
  anchorDate: string; // first day of an open block
  startsOn: string; // nothing before this date
  endsOn: string | null; // nothing after this date (inclusive)
  active: boolean;
};

export type ScheduleHours = { startTime: string; endTime: string } | null;

export const MAX_EVERY_N_WEEKS = 8;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isClockTime(value: unknown): value is string {
  return typeof value === "string" && TIME_RE.test(value);
}

// "9:00" / "09:00:00" -> "09:00:00" so string comparison orders correctly.
export function normalizeTime(value: string): string {
  const [h, m, s = "00"] = value.split(":");
  return `${h.padStart(2, "0")}:${m}:${s}`;
}

function dayNumber(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

function fromDayNumber(n: number): string {
  return new Date(n * 86_400_000).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  return fromDayNumber(dayNumber(date) + days);
}

export function weekdayOf(date: string): number {
  return new Date(dayNumber(date) * 86_400_000).getUTCDay();
}

// Which 7-day period (relative to the anchor) a date falls in.
function periodOf(schedule: AvailabilitySchedule, date: string): number {
  return Math.floor((dayNumber(date) - dayNumber(schedule.anchorDate)) / 7);
}

export function scheduleCoversDate(schedule: AvailabilitySchedule, date: string): boolean {
  if (!schedule.active) return false;
  if (date < schedule.startsOn) return false;
  if (schedule.endsOn !== null && date > schedule.endsOn) return false;
  if (!schedule.daysOfWeek.includes(weekdayOf(date))) return false;
  const n = Math.max(1, schedule.everyNWeeks);
  const period = periodOf(schedule, date);
  return ((period % n) + n) % n === 0;
}

// Hours the schedules give a date. One window per day: when schedules
// overlap, the day opens from the earliest start to the latest end.
export function hoursFromSchedules(
  date: string,
  schedules: AvailabilitySchedule[],
): ScheduleHours {
  let start: string | null = null;
  let end: string | null = null;
  for (const s of schedules) {
    if (!scheduleCoversDate(s, date)) continue;
    const sStart = normalizeTime(s.startTime);
    const sEnd = normalizeTime(s.endTime);
    if (start === null || sStart < start) start = sStart;
    if (end === null || sEnd > end) end = sEnd;
  }
  return start !== null && end !== null ? { startTime: start, endTime: end } : null;
}

// Moves a date back to the first day of the open stretch it sits in
// (e.g. Sat of a Fri–Sun stretch -> that Friday), so the cycle counts
// from the start of a stretch and never splits one across periods.
export function blockStartOf(date: string, days: number[]): string {
  if (days.length >= 7) return date;
  let start = date;
  for (let i = 0; i < 6 && days.includes(weekdayOf(addDays(start, -1))); i++) {
    start = addDays(start, -1);
  }
  return start;
}

export type Occurrence = { start: string; end: string; dates: string[] };

// The next `count` open blocks of a schedule on or after `fromDate` — a
// block is a run of covered dates inside one cycle period (e.g. one
// Fri–Sun weekend). Used for the "skip a weekend" list.
export function upcomingOccurrences(
  schedule: AvailabilitySchedule,
  fromDate: string,
  count: number,
): Occurrence[] {
  const out: Occurrence[] = [];
  if (!schedule.active || schedule.daysOfWeek.length === 0) return out;
  let cursor = fromDate < schedule.startsOn ? schedule.startsOn : fromDate;
  // Bounded scan: at most 8 weeks between blocks, so 2 years is plenty.
  const limit = dayNumber(cursor) + 730;
  let current: Occurrence | null = null;
  let currentPeriod = 0;
  while (dayNumber(cursor) <= limit && out.length < count) {
    if (schedule.endsOn !== null && cursor > schedule.endsOn) break;
    if (scheduleCoversDate(schedule, cursor)) {
      const period = periodOf(schedule, cursor);
      if (current && period === currentPeriod) {
        current.end = cursor;
        current.dates.push(cursor);
      } else {
        if (current) out.push(current);
        current = { start: cursor, end: cursor, dates: [cursor] };
        currentPeriod = period;
      }
    }
    cursor = addDays(cursor, 1);
  }
  if (current && out.length < count) out.push(current);
  return out;
}

// ---- Human-readable summary (footer "Studio Hours") ----

const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const LONG_DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
// Monday-first so a Fri–Sun weekend reads as one range.
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

export function orderDays(days: number[]): number[] {
  return WEEK_ORDER.filter((d) => days.includes(d));
}

function describeDays(days: number[]): string {
  const ordered = orderDays(days);
  const idx = ordered.map((d) => WEEK_ORDER.indexOf(d));
  const contiguous = idx.every((v, i) => i === 0 || v === idx[i - 1] + 1);
  if (ordered.length >= 3 && contiguous) {
    return `${SHORT_DAYS[ordered[0]]}–${SHORT_DAYS[ordered[ordered.length - 1]]}`;
  }
  return ordered.map((d) => SHORT_DAYS[d]).join(", ");
}

// "09:00:00" -> "9 AM", "17:30" -> "5:30 PM"
export function formatHourLabel(time: string): string {
  const [hStr, mStr] = time.split(":");
  const h = Number(hStr);
  const suffix = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return mStr === "00" ? `${h12} ${suffix}` : `${h12}:${mStr} ${suffix}`;
}

export function formatHoursRange(startTime: string, endTime: string): string {
  return `${formatHourLabel(startTime)}–${formatHourLabel(endTime)}`;
}

function describeFrequency(schedule: AvailabilitySchedule): string {
  const weekendOnly = schedule.daysOfWeek.every((d) => d === 5 || d === 6 || d === 0);
  const n = schedule.everyNWeeks;
  if (n <= 1) return weekendOnly ? "Weekends" : "Weekly";
  if (n === 2) return weekendOnly ? "Every other weekend" : "Every other week";
  return `Every ${n} weeks`;
}

export function describeSchedule(schedule: AvailabilitySchedule): string {
  return `${describeFrequency(schedule)}, ${describeDays(schedule.daysOfWeek)}, ${formatHoursRange(
    schedule.startTime,
    schedule.endTime,
  )}`;
}

// Schedules still in effect on or after `today`.
export function currentSchedules(
  schedules: AvailabilitySchedule[],
  today: string,
): AvailabilitySchedule[] {
  return schedules.filter(
    (s) => s.active && s.daysOfWeek.length > 0 && (s.endsOn === null || s.endsOn >= today),
  );
}

export const BY_APPOINTMENT = "By appointment";

export function describeSchedules(schedules: AvailabilitySchedule[], today: string): string {
  const live = currentSchedules(schedules, today);
  if (live.length === 0) return BY_APPOINTMENT;
  return Array.from(new Set(live.map(describeSchedule))).join("; ");
}

// schema.org OpeningHoursSpecification can't express "every other week",
// so this collapses the schedules to the days and widest hours they open.
export function openingHoursFromSchedules(
  schedules: AvailabilitySchedule[],
  today: string,
): { dayOfWeek: string[]; opens: string; closes: string } | null {
  const live = currentSchedules(schedules, today);
  if (live.length === 0) return null;
  const days = new Set<number>();
  let opens = "23:59";
  let closes = "00:00";
  for (const s of live) {
    s.daysOfWeek.forEach((d) => days.add(d));
    const start = normalizeTime(s.startTime).slice(0, 5);
    const end = normalizeTime(s.endTime).slice(0, 5);
    if (start < opens) opens = start;
    if (end > closes) closes = end;
  }
  return { dayOfWeek: orderDays([...days]).map((d) => LONG_DAYS[d]), opens, closes };
}

// Validates an admin-submitted schedule body. Returns the parsed schedule
// or an error message.
export function parseScheduleInput(
  body: unknown,
): { ok: true; schedule: AvailabilitySchedule } | { ok: false; error: string } {
  if (typeof body !== "object" || body === null) return { ok: false, error: "Invalid schedule." };
  const b = body as Record<string, unknown>;
  const name = typeof b.name === "string" ? b.name.trim() : "";
  if (!name || name.length > 80) return { ok: false, error: "Give the schedule a name (80 characters max)." };
  if (
    !Array.isArray(b.daysOfWeek) ||
    b.daysOfWeek.length === 0 ||
    !b.daysOfWeek.every((d) => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6)
  ) {
    return { ok: false, error: "Pick at least one day." };
  }
  if (!isClockTime(b.startTime) || !isClockTime(b.endTime)) {
    return { ok: false, error: "Enter start and end times." };
  }
  const startTime = normalizeTime(b.startTime);
  const endTime = normalizeTime(b.endTime);
  if (endTime <= startTime) return { ok: false, error: "End time must be after start time." };
  const everyNWeeks = Number(b.everyNWeeks);
  if (!Number.isInteger(everyNWeeks) || everyNWeeks < 1 || everyNWeeks > MAX_EVERY_N_WEEKS) {
    return { ok: false, error: `Repeat must be every 1–${MAX_EVERY_N_WEEKS} weeks.` };
  }
  if (!isIsoDate(b.anchorDate)) return { ok: false, error: "Pick the first open day." };
  const days = Array.from(new Set(b.daysOfWeek as number[])).sort();
  if (!days.includes(weekdayOf(b.anchorDate))) {
    return { ok: false, error: "The first open day must fall on one of the selected days." };
  }
  const anchorDate = blockStartOf(b.anchorDate, days);
  const startsOn = b.startsOn === undefined || b.startsOn === null ? anchorDate : b.startsOn;
  if (!isIsoDate(startsOn)) return { ok: false, error: "Invalid start date." };
  const endsOn = b.endsOn === undefined || b.endsOn === null || b.endsOn === "" ? null : b.endsOn;
  if (endsOn !== null && (!isIsoDate(endsOn) || endsOn < startsOn)) {
    return { ok: false, error: "End date must be on or after the start date." };
  }
  return {
    ok: true,
    schedule: {
      name,
      daysOfWeek: days,
      startTime,
      endTime,
      everyNWeeks,
      anchorDate,
      startsOn,
      endsOn,
      active: b.active === undefined ? true : b.active === true,
    },
  };
}
