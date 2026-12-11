"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { isPaidViaInvoice, type PaymentStatus } from "@/lib/adminBooking";
import type { PaymentSetup } from "@/lib/paymentSettings";
import { BUSINESS_TIME_ZONE } from "@/lib/scheduling";
import { formatTimeRange } from "@/lib/format";
import { AdminBadge, PaymentBadge, RepeatsBadge } from "../PaymentBadge";
import CancelPanel from "./CancelPanel";
import EditBookingForm from "./EditBookingForm";
import PaymentPanel from "./PaymentPanel";
import { BUTTON, LABEL, LINK_BUTTON, type DetailBooking, type TypeOption } from "./shared";

type Invoice = { status: string; hosted_invoice_url: string | null; created_at: string };
type Sibling = { id: string; start_time: string; end_time: string; status: string };

const stamp = (iso: string) =>
  new Date(iso).toLocaleString("en-US", {
    timeZone: BUSINESS_TIME_ZONE,
    dateStyle: "medium",
    timeStyle: "short",
  });

export default function BookingDetail({
  booking,
  typeName,
  typePriceCents,
  types,
  siblings,
  invoices,
  payment,
  paidByInvoice,
  paymentSetup,
  manageUrl,
  stripeUrl,
  documentPanel,
}: {
  booking: DetailBooking;
  typeName: string;
  typePriceCents: number | null;
  types: TypeOption[];
  siblings: Sibling[];
  invoices: Invoice[];
  payment: PaymentStatus;
  // A paid covering invoice settled this booking; clearing it here would leave the invoice paid.
  paidByInvoice: boolean;
  paymentSetup: PaymentSetup;
  manageUrl: string;
  stripeUrl: string | null;
  documentPanel?: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [copied, setCopied] = useState(false);
  const [resend, setResend] = useState<"idle" | "pending" | "sent" | "failed">("idle");

  const active = booking.status === "confirmed";
  const paid = payment.kind === "paid";
  // Own open invoice, or one on an earlier booking in the series.
  const hasOpenInvoice = invoices.some((i) => i.status === "open") || payment.kind === "invoiced";
  const inSeries = Boolean(booking.series_id);
  const hasEmail = Boolean(booking.client_email);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(manageUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copy this link", manageUrl);
    }
  }

  async function resendConfirmation() {
    setResend("pending");
    try {
      const res = await fetch(`/api/admin/bookings/${booking.id}/resend`, { method: "POST" });
      setResend(res.ok ? "sent" : "failed");
    } catch {
      setResend("failed");
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-serif text-3xl italic text-foreground sm:text-4xl">
          {booking.client_name}
        </h1>
        <Link
          href={`/admin/clients/${booking.id}`}
          className="mt-1 inline-block text-xs uppercase tracking-[0.15em] text-accent hover:underline"
        >
          Client history →
        </Link>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="border border-border px-2 py-0.5 text-[10px] uppercase tracking-[0.15em] text-muted">
            {booking.status}
          </span>
          {booking.source === "admin" && <AdminBadge />}
          {inSeries && <RepeatsBadge />}
          <PaymentBadge payment={payment} />
        </div>
      </div>

      <dl className="space-y-4 text-sm text-foreground">
        <div>
          <dt className={LABEL}>When</dt>
          <dd className="mt-1">{formatTimeRange(booking.start_time, booking.end_time)}</dd>
        </div>
        <div>
          <dt className={LABEL}>Type</dt>
          <dd className="mt-1">{typeName}</dd>
        </div>
        <div>
          <dt className={LABEL}>Contact</dt>
          <dd className="mt-1">
            {booking.client_email ? (
              <a href={`mailto:${booking.client_email}`} className="underline hover:text-accent">
                {booking.client_email}
              </a>
            ) : (
              <>
                <span className="text-muted">No email</span>
                {active && !editing && (
                  <>
                    {" "}
                    <button
                      type="button"
                      onClick={() => setEditing(true)}
                      className="underline hover:text-accent"
                    >
                      Add email
                    </button>
                  </>
                )}
              </>
            )}
            {booking.client_phone && (
              <>
                {" · "}
                <a href={`tel:${booking.client_phone}`} className="underline hover:text-accent">
                  {booking.client_phone}
                </a>
              </>
            )}
          </dd>
        </div>
        {(stripeUrl || invoices.some((i) => i.hosted_invoice_url)) && (
          <div>
            <dt className={LABEL}>Payment links</dt>
            <dd className="mt-1 flex flex-wrap gap-4">
              {stripeUrl && (
                <a
                  href={stripeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline hover:text-accent"
                >
                  Stripe payment
                </a>
              )}
              {invoices
                .filter((i) => i.hosted_invoice_url)
                .map((i) => (
                  <a
                    key={i.hosted_invoice_url}
                    href={i.hosted_invoice_url!}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline hover:text-accent"
                  >
                    Invoice ({i.status})
                  </a>
                ))}
            </dd>
          </div>
        )}
        {booking.notes && (
          <div>
            <dt className={LABEL}>Client notes</dt>
            <dd className="mt-1 whitespace-pre-wrap">{booking.notes}</dd>
          </div>
        )}
        {booking.internal_notes && (
          <div>
            <dt className={LABEL}>Private notes</dt>
            <dd className="mt-1 whitespace-pre-wrap">{booking.internal_notes}</dd>
          </div>
        )}
        <div className="text-xs text-muted">
          Created {stamp(booking.created_at)}
          {booking.canceled_at && ` · Canceled ${stamp(booking.canceled_at)}`}
        </div>
      </dl>

      {inSeries && siblings.length > 0 && (
        <div>
          <p className={LABEL}>Series</p>
          <ul className="mt-2 space-y-1 text-sm">
            {siblings.map((s) => (
              <li key={s.id}>
                {s.id === booking.id ? (
                  <span className="text-foreground">
                    {formatTimeRange(s.start_time, s.end_time)} · {s.status} (this booking)
                  </span>
                ) : (
                  <Link
                    href={`/admin/bookings/${s.id}`}
                    className="text-muted underline hover:text-foreground"
                  >
                    {formatTimeRange(s.start_time, s.end_time)} · {s.status}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-6">
        {/* With no email on file, this link is how the client gets their
            details (reschedule/cancel) — so it's the primary action. */}
        <button
          type="button"
          onClick={() => void copyLink()}
          className={hasEmail ? LINK_BUTTON : BUTTON}
        >
          {copied ? "Copied" : "Copy client manage link"}
        </button>
        {!hasEmail && (
          <span className="text-xs text-muted">No email on file — text or send this link to the client.</span>
        )}
        {active && !editing && (
          <button type="button" onClick={() => setEditing(true)} className={BUTTON}>
            Edit
          </button>
        )}
      </div>

      {active && editing && (
        <EditBookingForm booking={booking} types={types} onClose={() => setEditing(false)} />
      )}

      {documentPanel}

      {active && (
        <>
          <PaymentPanel
            id={booking.id}
            defaultCents={typePriceCents}
            canRecord={!paid && !hasOpenInvoice}
            canClear={paid && !paidByInvoice && booking.payment_method !== "stripe" && booking.amount_paid_cents !== null}
            showInvoice={!paid && !hasOpenInvoice}
            hasEmail={hasEmail}
            inSeries={inSeries}
            setup={paymentSetup}
          />

          <div className="flex flex-wrap items-center gap-6">
            {hasEmail ? (
              <button
                type="button"
                onClick={() => void resendConfirmation()}
                disabled={resend === "pending"}
                className={LINK_BUTTON}
              >
                {resend === "pending" ? "Sending…" : "Resend confirmation"}
              </button>
            ) : (
              <span className="text-xs text-muted">Add an email to send the confirmation.</span>
            )}
            {resend === "sent" && <span className="text-xs text-muted">Sent</span>}
            {resend === "failed" && <span className="text-xs text-red-700">Failed to send</span>}
            {!canceling && (
              <button type="button" onClick={() => setCanceling(true)} className={LINK_BUTTON}>
                Cancel booking
              </button>
            )}
          </div>

        </>
      )}

      {canceling && (
        <CancelPanel
          id={booking.id}
          inSeries={inSeries}
          refundCents={booking.amount_paid_cents ?? typePriceCents}
          hasPaymentIntent={Boolean(booking.payment_intent_id)}
          paidViaInvoice={isPaidViaInvoice(booking)}
          hasEmail={hasEmail}
          onClose={() => setCanceling(false)}
        />
      )}
    </div>
  );
}
