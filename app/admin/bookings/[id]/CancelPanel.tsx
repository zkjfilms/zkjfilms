"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatCents } from "@/lib/format";
import { SHARED_INVOICE_KEPT_OPEN, DIRECT_INVOICE_HAS_PAYMENTS } from "@/lib/adminBooking";
import { BUTTON, LINK_BUTTON } from "./shared";

export default function CancelPanel({
  id,
  inSeries,
  refundCents,
  hasPaymentIntent,
  paidViaInvoice,
  hasEmail,
  onClose,
}: {
  id: string;
  inSeries: boolean;
  refundCents: number | null;
  hasPaymentIntent: boolean;
  paidViaInvoice: boolean;
  hasEmail: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [sendEmail, setSendEmail] = useState(hasEmail);
  const [refundMode, setRefundMode] = useState<"full" | "minus_fee" | "custom" | "none">("full");
  const [customAmount, setCustomAmount] = useState("");
  const [series, setSeries] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [refundErrors, setRefundErrors] = useState<{ id: string; error: string }[]>([]);
  const [invoiceErrors, setInvoiceErrors] = useState<{ id: string; error: string }[]>([]);
  const [done, setDone] = useState<string | null>(null);

  async function confirm() {
    let refundCentsValue: number | undefined;
    if (hasPaymentIntent && refundMode === "custom") {
      const dollars = Number(customAmount.replace(/[$,\s]/g, ""));
      if (!Number.isFinite(dollars) || dollars <= 0) {
        setError("Enter the amount to refund.");
        return;
      }
      refundCentsValue = Math.round(dollars * 100);
      if (refundCents && refundCentsValue > refundCents) {
        setError(`That's more than the ${formatCents(refundCents)} paid.`);
        return;
      }
    }
    setPending(true);
    setError("");
    try {
      const res = await fetch(`/api/admin/bookings/${id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sendEmail,
          refundMode: hasPaymentIntent ? refundMode : "none",
          ...(refundCentsValue !== undefined ? { refundCents: refundCentsValue } : {}),
          series: inSeries && series,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Something went wrong. Please try again.");
        return;
      }
      const n = (data.canceledIds ?? []).length;
      setDone(
        `Canceled ${n} booking${n === 1 ? "" : "s"}; ${data.emailsSent ?? 0} email${data.emailsSent === 1 ? "" : "s"} sent.`,
      );
      setRefundErrors(data.refundErrors ?? []);
      setInvoiceErrors(data.invoiceErrors ?? []);
      router.refresh();
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setPending(false);
    }
  }

  if (done) {
    return (
      <div className="space-y-2 border border-border p-4 text-sm">
        <p className="text-foreground">{done}</p>
        {refundErrors.map((r) => (
          <p key={r.id} className="text-xs text-red-700">
            Refund failed: {r.error}
          </p>
        ))}
        {invoiceErrors.map((r, i) => (
          <p key={`${r.id}-${i}`} className="text-xs text-red-700">
            {r.error === SHARED_INVOICE_KEPT_OPEN || r.error === DIRECT_INVOICE_HAS_PAYMENTS
              ? r.error
              : `Couldn't void the open invoice: ${r.error}`}
          </p>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4 border border-accent p-4">
      <p className="text-xs uppercase tracking-[0.15em] text-foreground">Cancel booking</p>
      {hasEmail ? (
        <label className="flex items-center gap-2 text-sm text-foreground">
          <input
            type="checkbox"
            checked={sendEmail}
            onChange={(e) => setSendEmail(e.target.checked)}
          />
          Email the client
        </label>
      ) : (
        <p className="text-sm text-muted">No email on file — let the client know yourself.</p>
      )}
      {hasPaymentIntent && (
        <fieldset className="space-y-1 text-sm text-foreground">
          <legend className="mb-1 text-xs uppercase tracking-[0.15em] text-muted">Refund to their card</legend>
          {(
            [
              ["full", refundCents ? `Full refund (${formatCents(refundCents)})` : "Full refund"],
              ["minus_fee", "Refund minus the card processing fee"],
              ["custom", "Custom amount"],
              ["none", "No refund"],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className="flex items-center gap-2">
              <input
                type="radio"
                name="refund-mode"
                checked={refundMode === value}
                onChange={() => setRefundMode(value)}
                disabled={value === "custom" && inSeries && series}
              />
              {label}
            </label>
          ))}
          {refundMode === "custom" && (
            <input
              type="text"
              inputMode="decimal"
              value={customAmount}
              onChange={(e) => setCustomAmount(e.target.value)}
              placeholder="$0.00"
              aria-label="Refund amount"
              className="ml-6 w-32 border border-border bg-transparent px-2 py-1 text-sm"
            />
          )}
        </fieldset>
      )}
      {!hasPaymentIntent && paidViaInvoice && (
        <p className="text-sm text-muted">Paid via invoice — refund it in Stripe if needed.</p>
      )}
      {inSeries && (
        <fieldset className="space-y-1 text-sm text-foreground">
          <label className="flex items-center gap-2">
            <input type="radio" name="cancel-scope" checked={!series} onChange={() => setSeries(false)} />
            This booking only
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="cancel-scope"
              checked={series}
              onChange={() => {
                setSeries(true);
                if (refundMode === "custom") setRefundMode("full");
              }}
            />
            This and all future bookings in the series
          </label>
        </fieldset>
      )}
      {error && <p className="text-xs text-red-700">{error}</p>}
      <div className="flex gap-3">
        <button type="button" onClick={() => void confirm()} disabled={pending} className={BUTTON}>
          {pending ? "Canceling…" : "Confirm cancel"}
        </button>
        <button type="button" onClick={onClose} disabled={pending} className={LINK_BUTTON}>
          Keep booking
        </button>
      </div>
    </div>
  );
}
