import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { broadcastAvailabilityChange } from "@/lib/realtimeBroadcast";
import { SCHEDULE_COLUMNS, toSchedule, toScheduleRow, type ScheduleRow } from "@/lib/schedulesDb";
import { addDays, isIsoDate, parseScheduleInput } from "@/lib/schedules";
import { revalidateStudioHours } from "@/lib/studioHours";
import { utcIsoToBusinessDate } from "@/lib/scheduling";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Body: the full schedule, plus optional `effectiveFrom` ("YYYY-MM-DD").
// With effectiveFrom after the schedule's start, the old version ends the
// day before and the edited version takes over from that date, so past
// and nearer dates keep their hours. Without it, the edit applies to all
// dates.
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { id } = await params;
  if (!UUID_RE.test(id)) return Response.json({ error: "Not found." }, { status: 404 });

  const body = await request.json().catch(() => null);
  const parsed = parseScheduleInput(body);
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });
  const effectiveFrom = (body as Record<string, unknown>)?.effectiveFrom;
  if (effectiveFrom !== undefined && effectiveFrom !== null && !isIsoDate(effectiveFrom)) {
    return Response.json({ error: "Invalid start date for the change." }, { status: 400 });
  }

  const supabase = getSupabaseClient();
  const { data: existingRow, error: readError } = await supabase
    .from("availability_schedules")
    .select(SCHEDULE_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  if (readError) {
    console.error("availability_schedules read failed:", readError);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
  if (!existingRow) return Response.json({ error: "Not found." }, { status: 404 });
  const existing = toSchedule(existingRow as ScheduleRow);

  const split = typeof effectiveFrom === "string" && effectiveFrom > existing.startsOn;
  if (split) {
    const edited = { ...parsed.schedule, startsOn: effectiveFrom };
    if (edited.endsOn !== null && edited.endsOn < effectiveFrom) {
      return Response.json({ error: "End date must be on or after the change date." }, { status: 400 });
    }
    const { data: inserted, error: insertError } = await supabase
      .from("availability_schedules")
      .insert(toScheduleRow(edited))
      .select("id")
      .single();
    if (insertError) {
      console.error("availability_schedules split insert failed:", insertError);
      return Response.json({ error: "Something went wrong." }, { status: 500 });
    }
    // The old version stops the day before — or keeps its own earlier end.
    const dayBefore = addDays(effectiveFrom, -1);
    const oldEnd = existing.endsOn !== null && existing.endsOn < dayBefore ? existing.endsOn : dayBefore;
    const { error: endError } = await supabase
      .from("availability_schedules")
      .update({ ends_on: oldEnd })
      .eq("id", id);
    if (endError) {
      console.error("availability_schedules split end failed:", endError);
      await supabase.from("availability_schedules").delete().eq("id", inserted.id);
      return Response.json({ error: "Something went wrong." }, { status: 500 });
    }
    await broadcastAvailabilityChange({ date: effectiveFrom });
    revalidateStudioHours();
    return Response.json({ ok: true, id: inserted.id });
  }

  const { error } = await supabase
    .from("availability_schedules")
    .update(toScheduleRow(parsed.schedule))
    .eq("id", id);
  if (error) {
    console.error("availability_schedules update failed:", error);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
  await broadcastAvailabilityChange({ date: parsed.schedule.startsOn });
  revalidateStudioHours();
  return Response.json({ ok: true, id });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { id } = await params;
  if (!UUID_RE.test(id)) return Response.json({ error: "Not found." }, { status: 404 });
  const { error } = await getSupabaseClient().from("availability_schedules").delete().eq("id", id);
  if (error) {
    console.error("availability_schedules delete failed:", error);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
  await broadcastAvailabilityChange({ date: utcIsoToBusinessDate(new Date().toISOString()) });
  revalidateStudioHours();
  return Response.json({ ok: true });
}
