import { isClockTime, isIsoDate, normalizeTime } from "@/lib/schedules";

// Validates a bulk day-change request for /api/admin/availability-overrides.
const MAX_DATES = 400;

export type ChangePayload =
  | { dates: string[]; action: "closed" }
  | { dates: string[]; action: "reset" }
  | { dates: string[]; action: "open"; startTime: string; endTime: string };

export function parseChangePayload(body: unknown, singleDate: string | null): ChangePayload | string {
  if (typeof body !== "object" || body === null) return "Invalid request.";
  const b = body as Record<string, unknown>;

  // Older single-day shape: ?date=… with {clear} | {isClosed}.
  let action = b.action;
  let dates: unknown = b.dates;
  if (singleDate !== null) {
    dates = [singleDate];
    if (b.clear === true) action = "reset";
    else if (b.isClosed === true) action = "closed";
    else if (b.isClosed === false) action = "open";
  }

  if (
    !Array.isArray(dates) ||
    dates.length === 0 ||
    dates.length > MAX_DATES ||
    !dates.every((d) => isIsoDate(d))
  ) {
    return `Pick between 1 and ${MAX_DATES} valid dates.`;
  }
  const unique = Array.from(new Set(dates as string[])).sort();

  if (action === "closed" || action === "reset") return { dates: unique, action };
  if (action === "open") {
    if (!isClockTime(b.startTime) || !isClockTime(b.endTime)) return "Enter start and end times.";
    const startTime = normalizeTime(b.startTime);
    const endTime = normalizeTime(b.endTime);
    if (endTime <= startTime) return "End time must be after start time.";
    return { dates: unique, action, startTime, endTime };
  }
  return "Invalid action.";
}

