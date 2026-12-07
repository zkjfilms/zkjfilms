import type { SupabaseClient } from "@supabase/supabase-js";
import type { AvailabilitySchedule } from "@/lib/schedules";

export const SCHEDULE_COLUMNS =
  "id, name, days_of_week, start_time, end_time, every_n_weeks, anchor_date, starts_on, ends_on, active";

export type ScheduleRow = {
  id: string;
  name: string;
  days_of_week: number[];
  start_time: string;
  end_time: string;
  every_n_weeks: number;
  anchor_date: string;
  starts_on: string;
  ends_on: string | null;
  active: boolean;
};

export function toSchedule(row: ScheduleRow): AvailabilitySchedule {
  return {
    id: row.id,
    name: row.name,
    daysOfWeek: row.days_of_week,
    startTime: row.start_time,
    endTime: row.end_time,
    everyNWeeks: row.every_n_weeks,
    anchorDate: row.anchor_date,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    active: row.active,
  };
}

export function toScheduleRow(s: AvailabilitySchedule): Omit<ScheduleRow, "id"> {
  return {
    name: s.name,
    days_of_week: s.daysOfWeek,
    start_time: s.startTime,
    end_time: s.endTime,
    every_n_weeks: s.everyNWeeks,
    anchor_date: s.anchorDate,
    starts_on: s.startsOn,
    ends_on: s.endsOn,
    active: s.active,
  };
}

// Active schedules drive every availability computation — a failed read
// must throw, never look like "closed every day".
export async function fetchActiveSchedules(
  supabase: SupabaseClient,
): Promise<AvailabilitySchedule[]> {
  const { data, error } = await supabase
    .from("availability_schedules")
    .select(SCHEDULE_COLUMNS)
    .eq("active", true);
  if (error) throw error;
  return ((data ?? []) as ScheduleRow[]).map(toSchedule);
}

// Wraps a throwing loader in the `{ data, error }` shape Supabase queries
// return, so it can sit in the same Promise.all destructuring.
export async function settle<T>(
  promise: Promise<T>,
): Promise<{ data: T | null; error: unknown }> {
  try {
    return { data: await promise, error: null };
  } catch (error) {
    return { data: null, error };
  }
}
