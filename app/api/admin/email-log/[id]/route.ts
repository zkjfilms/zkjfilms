import { requireAdmin } from "@/lib/adminAccess";
import { isUuid } from "@/lib/relations";
import { getSupabaseClient } from "@/lib/supabase";

// Dismiss a failed email from "Needs attention" (handled another way).
export async function PATCH(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { id } = await params;
  if (!isUuid(id)) return Response.json({ error: "Not found." }, { status: 404 });
  const { error } = await getSupabaseClient()
    .from("email_log")
    .update({ acknowledged_at: new Date().toISOString() })
    .eq("id", id);
  if (error) {
    console.error("email_log acknowledge failed:", error);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
  return Response.json({ ok: true });
}
