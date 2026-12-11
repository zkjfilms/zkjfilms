import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSupabaseClient } from "@/lib/supabase";
import { businessToday, directSummary, loadDirectInvoiceByToken } from "@/lib/directInvoiceStore";
import { getPaymentSettings } from "@/lib/paymentSettingsStore";
import { formatBusinessDate, formatCents, formatDateOnly, formatPhoneDisplay } from "@/lib/format";
import { BUSINESS } from "@/lib/seo";
import CopyButton from "./CopyButton";
import { PrintButton, ReportPaymentForm } from "./InvoicePageActions";

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const H2 = "mb-3 text-xs uppercase tracking-[0.3em] text-muted";
const CARD = "border border-border p-5";

export function generateMetadata(): Metadata {
  return { title: "Invoice", robots: { index: false, follow: false } };
}

function Row({ label, value, copy }: { label: string; value: string; copy?: boolean }) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
      <span className="text-muted">{label}:</span>
      <span className="font-medium text-foreground">{value}</span>
      {copy && <CopyButton value={value} label={label} />}
    </p>
  );
}

export default async function InvoicePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!TOKEN_RE.test(token)) notFound();
  const supabase = getSupabaseClient();
  const inv = await loadDirectInvoiceByToken(supabase, token);
  if (!inv) notFound();

  if (inv.status === "void") {
    return (
      <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center px-6 py-24 text-center">
        <p className="mb-3 text-xs uppercase tracking-[0.3em] text-muted">Invoice {inv.invoice_number}</p>
        <h1 className="font-serif text-3xl italic text-foreground">This invoice has been canceled</h1>
        <p className="mt-4 text-muted">No payment is due. Questions? Email {BUSINESS.email}.</p>
      </div>
    );
  }

  const [settings, { count: openReports }] = await Promise.all([
    getPaymentSettings(supabase),
    supabase.from("invoice_payment_reports").select("id", { count: "exact", head: true }).eq("invoice_id", inv.id).is("resolved_at", null),
  ]);
  const summary = directSummary(inv, businessToday());
  const depositDue = inv.deposit_cents !== null && summary.paidCents < inv.deposit_cents ? inv.deposit_cents - summary.paidCents : null;
  const memo = inv.invoice_number;

  return (
    <div data-print-invoice className="mx-auto w-full max-w-2xl px-6 py-16 sm:px-10">
      <div className="mb-8 flex items-start justify-between gap-4">
        <div>
          <p className="mb-3 text-xs uppercase tracking-[0.3em] text-muted">{BUSINESS.name} · Invoice</p>
          <h1 className="font-serif text-4xl italic text-foreground">{inv.invoice_number}</h1>
          <p className="mt-3 text-sm text-muted">
            Billed to {inv.client_name} · Issued {formatBusinessDate(inv.created_at)}
            {inv.due_date && <> · Due {formatDateOnly(inv.due_date)}</>}
          </p>
        </div>
        <PrintButton />
      </div>

      {summary.status === "paid" && <p className="mb-8 border border-border p-4 text-foreground">Paid in full — thank you!</p>}
      {summary.status === "partial" && <p className="mb-8 border border-border p-4 text-foreground">Partially paid · {formatCents(summary.balanceCents)} remaining</p>}
      {summary.overdue && <p className="mb-8 border border-red-700 p-4 text-red-700">This invoice is past due.</p>}

      <section className="mb-10">
        <div className="border-t border-border">
          {inv.invoice_line_items.map((item) => (
            <div key={item.id} className="flex justify-between gap-6 border-b border-border/60 py-3 text-sm">
              <span className="text-foreground">{item.description}</span>
              <span className="text-foreground">{formatCents(item.amount_cents)}</span>
            </div>
          ))}
        </div>
        <div className="mt-4 space-y-1 text-right text-sm">
          <p className="text-muted">Total {formatCents(summary.totalCents)}</p>
          {summary.paidCents > 0 && <p className="text-muted">Paid {formatCents(summary.paidCents)}</p>}
          <p className="text-lg text-foreground">Balance due {formatCents(summary.balanceCents)}</p>
        </div>
        {inv.line_bookings.length > 0 && inv.location && <p className="mt-4 text-sm text-muted">Session location: {inv.location}</p>}
      </section>

      {summary.balanceCents > 0 && (
        <section className="mb-10 space-y-4">
          <h2 className={H2}>How to pay</h2>
          {depositDue !== null && (
            <p className="text-sm text-foreground">
              A deposit of {formatCents(depositDue)} reserves your date{inv.line_bookings.length > 0 ? " — your sessions are confirmed as soon as it arrives" : ""}.
              The rest is due {inv.due_date ? `by ${formatDateOnly(inv.due_date)}` : "later"}.
            </p>
          )}
          <p className="text-sm text-muted">Please include <span className="text-foreground">{memo}</span> in the memo so we can match your payment.</p>
          {inv.payment_methods.includes("zelle") && settings.zelleContact && (
            <div className={CARD}><p className="mb-2 text-foreground">Zelle</p><Row label="Send to" value={settings.zelleContact} copy /><Row label="Memo" value={memo} copy /></div>
          )}
          {inv.payment_methods.includes("venmo") && settings.venmoHandle && (
            <div className={CARD}>
              <p className="mb-2 text-foreground">Venmo</p>
              <Row label="Handle" value={`@${settings.venmoHandle}`} copy />
              <Row label="Note" value={memo} copy />
              <a data-print-hide href={`https://venmo.com/u/${encodeURIComponent(settings.venmoHandle)}`} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-xs text-accent hover:underline">Open in Venmo</a>
            </div>
          )}
          {inv.payment_methods.includes("check") && settings.checkPayableTo && settings.checkMailAddress && (
            <div className={CARD}>
              <p className="mb-2 text-foreground">Check</p>
              <Row label="Payable to" value={settings.checkPayableTo} />
              <Row label="Mail to" value={settings.checkMailAddress} copy />
              <Row label="Memo line" value={memo} />
            </div>
          )}
          {inv.payment_methods.includes("bank_transfer") && settings.routingNumber && settings.accountNumber && (
            <div className={CARD}>
              <p className="mb-2 text-foreground">Bank transfer (ACH / wire)</p>
              {settings.bankName && <Row label="Bank" value={settings.bankName} />}
              {settings.bankAccountName && <Row label="Account name" value={settings.bankAccountName} copy />}
              <Row label="Routing number" value={settings.routingNumber} copy />
              <Row label="Account number" value={settings.accountNumber} copy />
              {settings.accountType && <Row label="Account type" value={settings.accountType === "checking" ? "Checking" : "Savings"} />}
              <Row label="Reference" value={memo} copy />
            </div>
          )}
          {settings.extraInstructions && <p className="whitespace-pre-line text-sm text-muted">{settings.extraInstructions}</p>}
          <p className="border-l-2 border-accent pl-4 text-sm text-foreground">
            We will never email you new bank details. If you get a message saying our account changed, call us at{" "}
            {formatPhoneDisplay(BUSINESS.telephone)} before sending money.
          </p>
          <ReportPaymentForm token={token} methods={inv.payment_methods} alreadyReported={(openReports ?? 0) > 0} />
        </section>
      )}

      <p className="text-sm text-muted">Questions? Email {BUSINESS.email}.</p>
    </div>
  );
}
