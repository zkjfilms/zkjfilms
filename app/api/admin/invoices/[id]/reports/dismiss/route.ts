import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { isUuid } from "@/lib/adminBooking";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { id } = await params;
  if (!isUuid(id)) return Response.json({ error: "Invoice not found." }, { status: 404 });
  const { error } = await getSupabaseClient()
    .from("invoice_payment_reports")
    .update({ resolved_at: new Date().toISOString() })
    .eq("invoice_id", id)
    .is("resolved_at", null);
  if (error) {
    console.error("dismiss reports failed:", error);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
  return Response.json({ ok: true });
}
