import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { oneRel } from "@/lib/relations";
import { parseExportRange, paymentsCsv, type RecordMethod } from "@/lib/directInvoices";
import { businessToday } from "@/lib/directInvoiceStore";

type InvoiceRef = { invoice_number: string | null; client_name: string };

// Direct-invoice payments as CSV for taxes. Stripe payments stay in
// Stripe's own reports.
export async function GET(request: Request) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const url = new URL(request.url);
  const range = parseExportRange(
    { from: url.searchParams.get("from"), to: url.searchParams.get("to") },
    businessToday(),
  );
  if ("error" in range) return Response.json({ error: range.error }, { status: 400 });

  const { data, error } = await getSupabaseClient()
    .from("invoice_payments")
    .select("amount_cents, method, received_on, note, invoices(invoice_number, client_name)")
    .gte("received_on", range.from)
    .lte("received_on", range.to)
    .order("received_on", { ascending: true });
  if (error) {
    console.error("payments export failed:", error);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }

  const csv = paymentsCsv(
    (data ?? []).map((p) => {
      const inv = oneRel(p.invoices as InvoiceRef | InvoiceRef[] | null);
      return {
        receivedOn: p.received_on as string,
        invoiceNumber: inv?.invoice_number ?? null,
        clientName: inv?.client_name ?? "",
        method: p.method as RecordMethod,
        amountCents: p.amount_cents as number,
        note: (p.note as string | null) ?? null,
      };
    }),
  );
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="payments-${range.from}-to-${range.to}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
