import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { isClockTime, normalizeTime } from "@/lib/schedules";

type PresetInput = { name: string; startTime: string; endTime: string };

function parsePresets(body: unknown): PresetInput[] | string {
  if (!Array.isArray(body) || body.length > 20) return "Up to 20 saved hours.";
  const out: PresetInput[] = [];
  for (const item of body) {
    const p = (item ?? {}) as Record<string, unknown>;
    const name = typeof p.name === "string" ? p.name.trim() : "";
    if (!name || name.length > 40) return "Each saved hours needs a name (40 characters max).";
    if (!isClockTime(p.startTime) || !isClockTime(p.endTime)) return `Enter times for "${name}".`;
    const startTime = normalizeTime(p.startTime);
    const endTime = normalizeTime(p.endTime);
    if (endTime <= startTime) return `"${name}": end time must be after start time.`;
    out.push({ name, startTime, endTime });
  }
  return out;
}

// Replaces the whole list. Saved hours are only a picker — schedules and
// day changes copy the times, so nothing breaks when one is removed.
export async function PUT(request: Request) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const presets = parsePresets(await request.json().catch(() => null));
  if (typeof presets === "string") return Response.json({ error: presets }, { status: 400 });

  const supabase = getSupabaseClient();
  const { data: before, error: readError } = await supabase.from("hours_presets").select("id");
  if (readError) {
    console.error("hours_presets read failed:", readError);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
  let insertedIds: string[] = [];
  if (presets.length > 0) {
    const { data: inserted, error } = await supabase.from("hours_presets").insert(
      presets.map((p, i) => ({
        name: p.name,
        start_time: p.startTime,
        end_time: p.endTime,
        sort_order: i,
      })),
    ).select("id");
    insertedIds = (inserted ?? []).map((r) => r.id);
    if (error) {
      console.error("hours_presets insert failed:", error);
      return Response.json({ error: "Something went wrong." }, { status: 500 });
    }
  }
  // Insert first, then remove the old rows, so a failure never leaves the
  // list empty.
  const oldIds = (before ?? []).map((r) => r.id);
  if (oldIds.length > 0) {
    const { error } = await supabase.from("hours_presets").delete().in("id", oldIds);
    if (error) {
      console.error("hours_presets delete failed:", error);
      if (insertedIds.length > 0) await supabase.from("hours_presets").delete().in("id", insertedIds);
      return Response.json({ error: "Something went wrong." }, { status: 500 });
    }
  }
  return Response.json({ ok: true });
}
