import { getSupabaseClient } from "@/lib/supabase";
import { checkRateLimit, getClientIp } from "@/lib/rateLimit";
import { loadDirectInvoiceByToken } from "@/lib/directInvoiceStore";
import { MAX_OPEN_REPORTS, METHOD_LABELS, parsePaymentReport } from "@/lib/directInvoices";
import { formatCents } from "@/lib/format";
import { sendOwnerNote } from "@/lib/email";
import { SITE_URL } from "@/lib/seo";

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

// The only public write for direct invoices: a client says they've paid.
// It never changes paid status — the owner confirms by recording the payment.
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!TOKEN_RE.test(token)) return Response.json({ error: "Not found." }, { status: 404 });

  const { allowed } = await checkRateLimit({ ip: getClientIp(request), endpoint: "invoice-report", maxHits: 5, windowMinutes: 60 });
  if (!allowed) return Response.json({ error: "Too many requests. Please try again later." }, { status: 429 });

  const supabase = getSupabaseClient();
  let inv;
  try {
    inv = await loadDirectInvoiceByToken(supabase, token);
  } catch (err) {
    console.error("invoice report lookup failed:", err);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
  if (!inv || inv.status !== "open") return Response.json({ error: "This invoice isn't open." }, { status: 404 });

  const input = parsePaymentReport(await request.json().catch(() => null), inv.payment_methods);
  if ("error" in input) return Response.json({ error: input.error }, { status: 400 });
  if (input.kind === "spam") return Response.json({ ok: true });

  const { count, error: countError } = await supabase
    .from("invoice_payment_reports")
    .select("id", { count: "exact", head: true })
    .eq("invoice_id", inv.id)
    .is("resolved_at", null);
  if (countError) {
    console.error("open report count failed:", countError);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
  if ((count ?? 0) >= MAX_OPEN_REPORTS) {
    return Response.json({ error: "We've got your earlier message and will confirm soon." }, { status: 429 });
  }

  const { error } = await supabase.from("invoice_payment_reports").insert({
    invoice_id: inv.id,
    method: input.method,
    amount_cents: input.amountCents,
    note: input.note,
  });
  if (error) {
    console.error("invoice report insert failed:", error);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }

  const amount = input.amountCents ? formatCents(input.amountCents) : "a payment";
  const note = await sendOwnerNote({
    subject: `${inv.client_name} says they paid ${inv.invoice_number}`,
    lines: [
      `${inv.client_name} says they sent ${amount} via ${METHOD_LABELS[input.method]} for ${inv.invoice_number}.`,
      ...(input.note ? [`Their note: ${input.note}`] : []),
      "Check your account, then record the payment in Admin → Invoices.",
    ],
    link: { label: "Open invoices", url: `${SITE_URL}/admin/invoices` },
  });
  if (!note.ok) console.error("Payment report owner email failed:", note.error);
  return Response.json({ ok: true });
}
