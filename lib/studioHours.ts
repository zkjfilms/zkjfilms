import { revalidatePath } from "next/cache";
import { getSupabaseClient } from "@/lib/supabase";
import { fetchActiveSchedules } from "@/lib/schedulesDb";
import { describeSchedules, openingHoursFromSchedules } from "@/lib/schedules";
import { utcIsoToBusinessDate } from "@/lib/scheduling";
import { BUSINESS } from "@/lib/seo";

// Shown if the database can't be read while a page renders, so the footer
// never goes blank. Keep in step with the live schedule.
export const STUDIO_HOURS_FALLBACK = "Every other weekend, Fri–Sun, 9 AM–5 PM";

function businessToday(): string {
  return utcIsoToBusinessDate(new Date().toISOString());
}

// The footer's "Studio Hours" line: the owner's own wording if set,
// otherwise generated from the active schedules.
export async function getStudioHoursText(): Promise<string> {
  try {
    const supabase = getSupabaseClient();
    const [schedules, { data: limits, error }] = await Promise.all([
      fetchActiveSchedules(supabase),
      supabase.from("scheduling_limits").select("hours_display_text").single(),
    ]);
    if (error) throw error;
    const custom = (limits?.hours_display_text ?? "").trim();
    return custom || describeSchedules(schedules, businessToday());
  } catch (error) {
    console.error("Studio hours read failed:", error);
    return STUDIO_HOURS_FALLBACK;
  }
}

// schema.org opening hours for the business JSON-LD.
export async function getOpeningHours(): Promise<{
  dayOfWeek: string[];
  opens: string;
  closes: string;
}> {
  try {
    const schedules = await fetchActiveSchedules(getSupabaseClient());
    return openingHoursFromSchedules(schedules, businessToday()) ?? BUSINESS.hours;
  } catch (error) {
    console.error("Opening hours read failed:", error);
    return BUSINESS.hours;
  }
}

// Every page renders the footer, so a schedule change refreshes them all
// (each re-renders on its next visit).
export function revalidateStudioHours(): void {
  revalidatePath("/", "layout");
}
