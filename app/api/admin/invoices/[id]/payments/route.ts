import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { isUuid } from "@/lib/adminBooking";
import { recordDirectPayment } from "@/lib/directInvoiceStore";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { id } = await params;
  if (!isUuid(id)) return Response.json({ error: "Invoice not found." }, { status: 404 });
  try {
    const result = await recordDirectPayment(getSupabaseClient(), id, await request.json().catch(() => null));
    if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
    return Response.json({ summary: result.summary, receiptFailed: result.receiptFailed });
  } catch (err) {
    console.error("record payment failed:", err);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
}
