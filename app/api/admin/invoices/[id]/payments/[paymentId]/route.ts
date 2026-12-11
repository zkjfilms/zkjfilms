import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { isUuid } from "@/lib/adminBooking";
import { undoDirectPayment } from "@/lib/directInvoiceStore";

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string; paymentId: string }> }) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { id, paymentId } = await params;
  if (!isUuid(id) || !isUuid(paymentId)) return Response.json({ error: "Not found." }, { status: 404 });
  try {
    const result = await undoDirectPayment(getSupabaseClient(), id, paymentId);
    if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
    return Response.json({ summary: result.summary });
  } catch (err) {
    console.error("undo payment failed:", err);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
}
