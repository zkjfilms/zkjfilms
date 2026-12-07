import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { resolveHoursForDate, daysInMonth } from "@/lib/scheduling";
import { broadcastAvailabilityChange } from "@/lib/realtimeBroadcast";
import { fetchActiveSchedules } from "@/lib/schedulesDb";
import { hoursFromSchedules, isIsoDate } from "@/lib/schedules";
import { parseChangePayload } from "@/lib/dayChanges";

// Day changes ("overrides") sit on top of the recurring schedules: a date
// with a row here ignores the schedules entirely.

export async function GET(request: Request) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const params = new URL(request.url).searchParams;
  const monthParam = params.get("month");
  const upcoming = params.get("upcoming");
  const supabase = getSupabaseClient();

  // ?upcoming=YYYY-MM-DD lists every day change from that date on, for the
  // "Day changes" list on the availability page.
  if (upcoming !== null) {
    if (!isIsoDate(upcoming)) {
      return Response.json({ error: "upcoming must be YYYY-MM-DD." }, { status: 400 });
    }
    const { data, error } = await supabase
      .from("availability_overrides")
      .select("date, start_time, end_time, is_closed")
      .gte("date", upcoming)
      .order("date", { ascending: true })
      .limit(400);
    if (error) {
      console.error("availability_overrides list failed:", error);
      return Response.json({ error: "Something went wrong." }, { status: 500 });
    }
    return Response.json({
      overrides: (data ?? []).map((o) => ({
        date: o.date,
        isClosed: o.is_closed,
        startTime: o.start_time,
        endTime: o.end_time,
      })),
    });
  }

  if (!monthParam || !/^\d{4}-\d{2}$/.test(monthParam)) {
    return Response.json({ error: "month must be YYYY-MM." }, { status: 400 });
  }
  const [year, month] = monthParam.split("-").map(Number);
  const dates = daysInMonth(year, month);
  const firstDate = dates[0];
  const lastDate = dates[dates.length - 1];

  let schedules;
  try {
    schedules = await fetchActiveSchedules(supabase);
  } catch (error) {
    console.error("availability_schedules read failed:", error);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
  const [{ data: overrides, error: overridesError }, { data: blocked, error: blockedError }] = await Promise.all([
    supabase
      .from("availability_overrides")
      .select("date, start_time, end_time, is_closed")
      .gte("date", firstDate)
      .lte("date", lastDate),
    supabase.from("blocked_times").select("date").gte("date", firstDate).lte("date", lastDate),
  ]);
  if (overridesError || blockedError) {
    console.error("availability month read failed:", overridesError ?? blockedError);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }

  const overridesShaped = (overrides ?? []).map((o) => ({
    date: o.date,
    startTime: o.start_time,
    endTime: o.end_time,
    isClosed: o.is_closed,
  }));
  const blockedCounts = new Map<string, number>();
  for (const b of blocked ?? []) {
    blockedCounts.set(b.date, (blockedCounts.get(b.date) ?? 0) + 1);
  }

  const days = dates.map((date) => ({
    date,
    hours: resolveHoursForDate(date, schedules, overridesShaped),
    scheduleHours: hoursFromSchedules(date, schedules),
    hasOverride: overridesShaped.some((o) => o.date === date),
    blockedCount: blockedCounts.get(date) ?? 0,
  }));
  return Response.json({ days });
}

// Body: { dates: ["YYYY-MM-DD", …], action: "open" | "closed" | "reset",
//         startTime?, endTime? }  — "reset" removes the day change so the
// schedules apply again.
export async function POST(request: Request) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const singleDate = new URL(request.url).searchParams.get("date");
  const payload = parseChangePayload(await request.json().catch(() => null), singleDate);
  if (typeof payload === "string") {
    return Response.json({ error: payload }, { status: 400 });
  }

  const supabase = getSupabaseClient();
  const { error } =
    payload.action === "reset"
      ? await supabase.from("availability_overrides").delete().in("date", payload.dates)
      : await supabase.from("availability_overrides").upsert(
          payload.dates.map((date) =>
            payload.action === "closed"
              ? { date, is_closed: true, start_time: null, end_time: null }
              : {
                  date,
                  is_closed: false,
                  start_time: payload.startTime,
                  end_time: payload.endTime,
                },
          ),
          { onConflict: "date" },
        );
  if (error) {
    console.error("availability_overrides change failed:", error);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
  // Clients refetch on any availability_changed message, so one is enough.
  await broadcastAvailabilityChange({ date: payload.dates[0] });
  return Response.json({ ok: true, count: payload.dates.length });
}
