"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { PaymentMethod } from "@/lib/adminBooking";
import { RECORD_METHODS, METHOD_LABELS, type InvoiceProvider } from "@/lib/directInvoices";
import type { PaymentSetup } from "@/lib/paymentSettings";
import ProviderChoice from "../ProviderChoice";
import {
  BUTTON,
  FIELD,
  LABEL,
  LINK_BUTTON,
  centsToDollars,
  dollarsToCents,
} from "./shared";

export default function PaymentPanel({
  id,
  defaultCents,
  canRecord,
  canClear,
  showInvoice,
  hasEmail,
  inSeries,
  setup,
}: {
  id: string;
  defaultCents: number | null;
  canRecord: boolean; // unpaid and no open invoice (own or series)
  canClear: boolean; // paid with a non-Stripe method
  showInvoice: boolean; // unpaid and no open invoice
  hasEmail: boolean; // Stripe invoices go to the client's email
  inSeries: boolean;
  setup: PaymentSetup;
}) {
  const router = useRouter();
  const [payAmount, setPayAmount] = useState(centsToDollars(defaultCents));
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [invAmount, setInvAmount] = useState(centsToDollars(defaultCents));
  const [dueDate, setDueDate] = useState("");
  const [provider, setProvider] = useState<InvoiceProvider>(setup.defaultProvider);
  const [includeSeries, setIncludeSeries] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [invoiceUrl, setInvoiceUrl] = useState<string | null>(null);
  const [invoiceSent, setInvoiceSent] = useState(false);

  async function patchPayment(payment: { amountCents: number; method: PaymentMethod } | null) {
    setPending(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/bookings/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payment }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Something went wrong. Please try again.");
        return;
      }
      router.refresh();
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setPending(false);
    }
  }

  function recordPayment() {
    const amountCents = dollarsToCents(payAmount);
    if (!Number.isInteger(amountCents) || amountCents <= 0) {
      setError("Enter a valid payment amount.");
      return;
    }
    void patchPayment({ amountCents, method });
  }

  async function sendInvoice() {
    const amountCents = dollarsToCents(invAmount);
    if (!Number.isInteger(amountCents) || amountCents <= 0) {
      setError("Enter a valid invoice amount.");
      return;
    }
    setPending(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/bookings/${id}/invoice`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amountCents,
          dueDate: dueDate || null,
          includeSeries: inSeries && includeSeries,
          provider,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Something went wrong. Please try again.");
        return;
      }
      setInvoiceUrl(data.invoiceUrl ?? null);
      setInvoiceSent(true);
      router.refresh();
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-6">
      {canRecord && (
        <div className="space-y-3">
          <p className={LABEL}>Record payment</p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="rec-amount" className={LABEL}>
                Amount ($)
              </label>
              <input
                id="rec-amount"
                type="number"
                min="0.01"
                step="0.01"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                className={FIELD}
              />
            </div>
            <div>
              <label htmlFor="rec-method" className={LABEL}>
                Method
              </label>
              <select
                id="rec-method"
                value={method}
                onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                className={FIELD}
              >
                {RECORD_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {METHOD_LABELS[m]}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <button type="button" onClick={recordPayment} disabled={pending} className={BUTTON}>
            Record payment
          </button>
        </div>
      )}

      {canClear && (
        <button
          type="button"
          onClick={() => void patchPayment(null)}
          disabled={pending}
          className={LINK_BUTTON}
        >
          Clear payment
        </button>
      )}

      {showInvoice && !hasEmail && (
        <p className="text-sm text-muted">Add the client&apos;s email to send an invoice.</p>
      )}

      {showInvoice && hasEmail && (
        <div className="space-y-3">
          <p className={LABEL}>Send invoice</p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="inv-amount" className={LABEL}>
                Amount ($)
              </label>
              <input
                id="inv-amount"
                type="number"
                min="0.01"
                step="0.01"
                value={invAmount}
                onChange={(e) => setInvAmount(e.target.value)}
                className={FIELD}
              />
            </div>
            <div>
              <label htmlFor="inv-due" className={LABEL}>
                Due date (optional)
              </label>
              <input
                id="inv-due"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className={FIELD}
              />
            </div>
          </div>
          <ProviderChoice name="detail-invoice-provider" value={provider} onChange={setProvider} setup={setup} />
          {inSeries && (
            <label className="flex items-center gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                checked={includeSeries}
                onChange={(e) => setIncludeSeries(e.target.checked)}
              />
              Include the rest of the series
            </label>
          )}
          <button type="button" onClick={() => void sendInvoice()} disabled={pending} className={BUTTON}>
            {pending ? "Working…" : "Send invoice"}
          </button>
        </div>
      )}

      {invoiceSent && (
        <p className="text-sm text-muted">
          {invoiceUrl ? (
            <a
              href={invoiceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="underline hover:text-foreground"
            >
              Invoice sent
            </a>
          ) : (
            "Invoice sent"
          )}
        </p>
      )}
      {error && <p className="text-xs text-red-700">{error}</p>}
    </div>
  );
}
