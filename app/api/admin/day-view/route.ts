import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { fetchActiveSchedules, settle } from "@/lib/schedulesDb";
import { businessDayUtcBounds, computeOpenSlots, resolveHoursForDate } from "@/lib/scheduling";
import { fetchOpenSlotsForDate, type AppointmentTypeRow } from "@/lib/availabilityQuery";

export async function GET(request: Request) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const url = new URL(request.url);
  const date = url.searchParams.get("date");
  const appointmentTypeId = url.searchParams.get("appointmentTypeId");
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return Response.json({ error: "date must be YYYY-MM-DD." }, { status: 400 });
  }

  const supabase = getSupabaseClient();
  // bookings.start_time is timestamptz — "this day" has to mean the UTC
  // window of the business-local calendar day, not `${date}T00:00:00Z`..
  // `${date}T23:59:59Z`, or an evening America/Chicago booking (already the
  // next day in UTC) shows up on the wrong date in the admin's day view.
  // The open-slots query below already goes through fetchOpenSlotsForDate,
  // which uses these same bounds.
  const { startUtc, endUtc } = businessDayUtcBounds(date);
  const [{ data: bookings }, { data: blockedTimes }, { data: schedules, error: schedulesError }, { data: overrides, error: overridesError }] =
    await Promise.all([
      supabase
        .from("bookings")
        .select("id, client_name, start_time, end_time, appointment_type_id, status")
        .gte("start_time", startUtc)
        .lt("start_time", endUtc)
        .in("status", ["confirmed", "pending"])
        .order("start_time", { ascending: true }),
      supabase
        .from("blocked_times")
        .select("id, start_time, end_time, reason")
        .eq("date", date)
        .order("start_time", { ascending: true }),
      settle(fetchActiveSchedules(supabase)),
      supabase
        .from("availability_overrides")
        .select("date, start_time, end_time, is_closed")
        .eq("date", date),
    ]);

  if (schedulesError || overridesError) {
    console.error("day-view hours read failed:", schedulesError ?? overridesError);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
  const hours = resolveHoursForDate(
    date,
    schedules ?? [],
    (overrides ?? []).map((o) => ({
      date: o.date,
      startTime: o.start_time,
      endTime: o.end_time,
      isClosed: o.is_closed,
    })),
  );

  let openSlots: ReturnType<typeof computeOpenSlots> = [];
  if (appointmentTypeId && hours) {
    const { data: type } = await supabase
      .from("appointment_types")
      .select("id, name, duration_minutes, buffer_before_minutes, buffer_after_minutes, price_cents, requires_payment, color")
      .eq("id", appointmentTypeId)
      .single();
    if (type) {
      openSlots = await fetchOpenSlotsForDate({ date, appointmentType: type as AppointmentTypeRow });
    }
  }

  return Response.json({ hours, bookings, blockedTimes, openSlots });
}
