import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { broadcastAvailabilityChange } from "@/lib/realtimeBroadcast";
import { SCHEDULE_COLUMNS, toSchedule, toScheduleRow, type ScheduleRow } from "@/lib/schedulesDb";
import { describeSchedules, parseScheduleInput } from "@/lib/schedules";
import { revalidateStudioHours } from "@/lib/studioHours";
import { utcIsoToBusinessDate } from "@/lib/scheduling";

// Everything the schedules panel needs in one read: all schedules (paused
// ones too), saved hours, and the footer wording.
export async function GET() {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const supabase = getSupabaseClient();
  const [schedules, presets, limits] = await Promise.all([
    supabase
      .from("availability_schedules")
      .select(SCHEDULE_COLUMNS)
      .order("active", { ascending: false })
      .order("created_at", { ascending: true }),
    supabase
      .from("hours_presets")
      .select("id, name, start_time, end_time")
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true }),
    supabase.from("scheduling_limits").select("hours_display_text").single(),
  ]);
  for (const r of [schedules, presets, limits]) {
    if (r.error) {
      console.error("availability schedules read failed:", r.error);
      return Response.json({ error: "Something went wrong." }, { status: 500 });
    }
  }
  const shaped = ((schedules.data ?? []) as ScheduleRow[]).map(toSchedule);
  const today = utcIsoToBusinessDate(new Date().toISOString());
  return Response.json({
    schedules: shaped,
    presets: (presets.data ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      startTime: p.start_time,
      endTime: p.end_time,
    })),
    hoursDisplayText: limits.data?.hours_display_text ?? "",
    generatedHoursText: describeSchedules(shaped, today),
    today,
  });
}

export async function POST(request: Request) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const parsed = parseScheduleInput(await request.json().catch(() => null));
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });

  const { data, error } = await getSupabaseClient()
    .from("availability_schedules")
    .insert(toScheduleRow(parsed.schedule))
    .select("id")
    .single();
  if (error) {
    console.error("availability_schedules insert failed:", error);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
  await broadcastAvailabilityChange({ date: parsed.schedule.startsOn });
  revalidateStudioHours();
  return Response.json({ ok: true, id: data.id });
}
