"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatCents } from "@/lib/format";
import type { AppointmentType } from "@/app/admin/appointment-types/AppointmentTypeList";
import {
  canVoidDirect,
  directStatusLabel,
  formInitialFromInvoice,
  sumCents,
  summarizeDirectInvoice,
  type InvoiceForForm,
} from "@/lib/directInvoices";
import type { PaymentSetup } from "@/lib/paymentSettings";
import InvoiceForm from "./InvoiceForm";
import DirectInvoicePanel, { type PanelInvoice } from "./DirectInvoicePanel";

type InvoiceLineItem = { id: string; description: string; amount_cents: number; sort_order: number };

type Invoice = InvoiceForForm &
  PanelInvoice & {
    id: string;
    status: "draft" | "open" | "paid" | "void" | "uncollectible";
    invoice_number: string | null;
    session_date_time: string | null;
    booking_conflict: boolean;
    invoice_line_items: InvoiceLineItem[];
  };

type BookingOption = {
  id: string;
  client_name: string;
  client_email: string;
  client_phone: string | null;
  start_time: string;
  end_time: string;
  status: string;
};

type FormState = null | { mode: "new" } | { mode: "edit" | "duplicate"; invoice: Invoice };

const BADGE = "ml-2 inline-block border border-border px-1.5 py-0.5 text-[10px] uppercase tracking-[0.15em] text-muted";

function VoidButton({ invoiceId }: { invoiceId: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);

  async function handleVoid() {
    setPending(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/invoices/${invoiceId}/void`, { method: "POST" });
      if (!response.ok) {
        const data: { error?: string } = await response.json().catch(() => ({}));
        setError(data.error ?? "Failed to void.");
        setConfirming(false);
        return;
      }
      router.refresh();
    } catch {
      setError("Failed to void.");
      setConfirming(false);
    } finally {
      setPending(false);
    }
  }

  if (confirming) {
    return (
      <div className="flex items-center gap-3 text-xs">
        <button
          type="button"
          onClick={handleVoid}
          disabled={pending}
          className="text-red-700 underline-offset-4 hover:underline disabled:opacity-50"
        >
          {pending ? "Voiding…" : "Confirm void"}
        </button>
        <button
          type="button"
          onClick={() => setConfirming(false)}
          disabled={pending}
          className="text-muted hover:text-foreground disabled:opacity-50"
        >
          Cancel
        </button>
        {error && <span className="text-red-700">{error}</span>}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => setConfirming(true)}
      className="text-left text-xs text-muted underline-offset-4 transition-colors hover:text-red-700 hover:underline"
    >
      Void
    </button>
  );
}

function ResendButton({ invoiceId }: { invoiceId: string }) {
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  async function handleResend() {
    setPending(true);
    setError("");
    setSent(false);
    try {
      const response = await fetch(`/api/admin/invoices/${invoiceId}/resend`, { method: "POST" });
      if (!response.ok) {
        const data: { error?: string } = await response.json().catch(() => ({}));
        setError(data.error ?? "Failed to resend.");
        return;
      }
      setSent(true);
    } catch {
      setError("Failed to resend.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={handleResend}
        disabled={pending}
        className="text-left text-xs text-muted underline-offset-4 transition-colors hover:text-foreground hover:underline disabled:opacity-50"
      >
        {pending ? "Sending…" : sent ? "Sent!" : "Resend"}
      </button>
      {error && <span className="text-xs text-red-700">{error}</span>}
    </div>
  );
}

export default function InvoiceList({
  initialInvoices,
  appointmentTypes,
  bookings,
  paymentSetup,
  today,
}: {
  initialInvoices: Invoice[];
  appointmentTypes: AppointmentType[];
  bookings: BookingOption[];
  paymentSetup: PaymentSetup;
  today: string; // business-timezone YYYY-MM-DD, computed on the server
}) {
  const [form, setForm] = useState<FormState>(null);

  function openForm(next: FormState) {
    setForm(next);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <div className="space-y-8">
      {form ? (
        <InvoiceForm
          key={form.mode === "new" ? "new" : `${form.mode}-${form.invoice.id}`}
          appointmentTypes={appointmentTypes}
          bookings={bookings}
          paymentSetup={paymentSetup}
          initial={
            form.mode === "new"
              ? undefined
              : formInitialFromInvoice(form.invoice, form.mode, paymentSetup.configuredMethods)
          }
          editInvoiceId={form.mode === "edit" ? form.invoice.id : undefined}
          onDone={() => setForm(null)}
          onCancel={() => setForm(null)}
        />
      ) : (
        <button
          type="button"
          onClick={() => setForm({ mode: "new" })}
          className="border border-foreground px-6 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background"
        >
          New invoice
        </button>
      )}

      {initialInvoices.length === 0 ? (
        <p className="text-muted">No invoices yet.</p>
      ) : (
        <div className="border-t border-border">
          {initialInvoices.map((invoice) => {
            const direct = invoice.payment_provider === "direct";
            const totalCents = sumCents(invoice.invoice_line_items);
            const summary = direct
              ? summarizeDirectInvoice({
                  status: invoice.status,
                  totalCents,
                  paidCents: sumCents(invoice.invoice_payments),
                  dueDate: invoice.due_date,
                  today,
                })
              : null;
            const canVoid = direct
              ? canVoidDirect({ status: invoice.status, paymentCount: invoice.invoice_payments.length }).ok
              : invoice.status === "open" || invoice.status === "draft";
            return (
              <div key={invoice.id} className="border-b border-border/60 py-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="text-foreground">
                      {invoice.client_name}
                      <span className={BADGE}>{direct ? "Direct" : "Stripe"}</span>
                      {invoice.invoice_number && (
                        <span className="ml-2 text-xs text-muted">{invoice.invoice_number}</span>
                      )}
                      <span
                        className={`ml-2 text-xs uppercase tracking-[0.15em] ${summary?.overdue ? "text-red-700" : "text-muted"}`}
                      >
                        {summary ? directStatusLabel(summary) : invoice.status}
                      </span>
                    </p>
                    <p className="text-sm text-muted">
                      {formatCents(totalCents)}
                      {invoice.due_date
                        ? ` · due ${new Date(`${invoice.due_date}T00:00:00`).toLocaleDateString("en-US")}`
                        : ""}
                    </p>
                    {invoice.session_date_time && (
                      <p className="text-sm text-muted">{invoice.session_date_time}</p>
                    )}
                    {invoice.booking_conflict && (
                      <p className="text-sm text-red-700">⚠ Slot no longer available — needs rescheduling</p>
                    )}
                  </div>
                  <div className="flex items-center gap-4">
                    {invoice.hosted_invoice_url && (
                      <a
                        href={invoice.hosted_invoice_url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs text-muted underline-offset-4 transition-colors hover:text-foreground hover:underline"
                      >
                        View
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => openForm({ mode: "duplicate", invoice })}
                      className="text-xs text-muted underline-offset-4 transition-colors hover:text-foreground hover:underline"
                    >
                      Duplicate
                    </button>
                    {invoice.status === "open" && <ResendButton invoiceId={invoice.id} />}
                    {canVoid && <VoidButton invoiceId={invoice.id} />}
                  </div>
                </div>
                {direct && summary && (
                  <DirectInvoicePanel
                    invoice={invoice}
                    summary={summary}
                    today={today}
                    setup={paymentSetup}
                    onFullEdit={() => openForm({ mode: "edit", invoice })}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
