import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { revalidateStudioHours } from "@/lib/studioHours";

// Body: { text } — the footer's "Studio Hours" wording. Blank goes back
// to the wording generated from the schedules.
export async function PUT(request: Request) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const body = (await request.json().catch(() => null)) as { text?: unknown } | null;
  if (!body || typeof body.text !== "string" || body.text.length > 160) {
    return Response.json({ error: "Keep it under 160 characters." }, { status: 400 });
  }
  const text = body.text.trim();
  const { error } = await getSupabaseClient()
    .from("scheduling_limits")
    .update({ hours_display_text: text || null })
    .eq("id", true);
  if (error) {
    console.error("hours_display_text update failed:", error);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
  revalidateStudioHours();
  return Response.json({ ok: true });
}
