import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { isUuid } from "@/lib/adminBooking";
import { editDirectInvoice } from "@/lib/directInvoiceStore";
import { getPaymentSettings } from "@/lib/paymentSettingsStore";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { id } = await params;
  if (!isUuid(id)) return Response.json({ error: "Invoice not found." }, { status: 404 });
  try {
    const supabase = getSupabaseClient();
    const settings = await getPaymentSettings(supabase);
    const result = await editDirectInvoice(supabase, id, await request.json().catch(() => null), settings);
    if (!result.ok) return Response.json({ error: result.error }, { status: result.status });
    return Response.json({ invoice: result.invoice, mode: result.mode });
  } catch (err) {
    console.error("edit invoice failed:", err);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
}
