import Stripe from "stripe";
import { SITE_URL } from "@/lib/seo";
import { requireEnv } from "@/lib/env";

// Server-side Stripe client. Mirrors lib/supabase.ts's
// getSupabaseClient() — a fresh client per call, no shared module-level
// singleton, so nothing here can leak across requests.

export function getStripeClient(): Stripe {
  return new Stripe(requireEnv("STRIPE_SECRET_KEY"));
}

const HOLD_SECONDS = 30 * 60;

export async function createFullPaymentCheckoutSession(params: {
  bookingId: string;
  bookingToken: string;
  amountCents: number;
  appointmentTypeName: string;
  clientEmail: string;
}): Promise<Stripe.Checkout.Session> {
  const stripe = getStripeClient();
  return stripe.checkout.sessions.create({
    mode: "payment",
    payment_method_types: ["card"],
    customer_email: params.clientEmail,
    line_items: [
      {
        price_data: {
          currency: "usd",
          unit_amount: params.amountCents,
          product_data: { name: params.appointmentTypeName },
        },
        quantity: 1,
      },
    ],
    metadata: { purpose: "booking_payment", bookingId: params.bookingId },
    // Lands on the client's own booking page, which shows "Finalizing…"
    // until the payment webhook confirms the booking.
    success_url: `${SITE_URL}/manage/${params.bookingToken}?booked=1`,
    cancel_url: `${SITE_URL}/book`,
    expires_at: Math.floor(Date.now() / 1000) + HOLD_SECONDS,
  });
}

// What a client self-cancel refunds: the amount paid minus Stripe's
// processing fee, which Stripe keeps on a refund. Pure, for testing.
export function refundAfterFeeCents(paidCents: number, feeCents: number): number {
  return Math.max(0, paidCents - Math.max(0, feeCents));
}

export type RefundMode =
  | { type: "full" }
  | { type: "minus_fee" }
  | { type: "custom"; cents: number }
  | { type: "none" };

// How much to refund, never more than what's left on the charge.
export function refundAmountCents(
  mode: RefundMode,
  paidCents: number,
  feeCents: number,
  alreadyRefundedCents = 0,
): number {
  const remaining = Math.max(0, paidCents - Math.max(0, alreadyRefundedCents));
  const wanted =
    mode.type === "full"
      ? paidCents
      : mode.type === "minus_fee"
        ? refundAfterFeeCents(paidCents, feeCents)
        : mode.type === "custom"
          ? Math.max(0, Math.round(mode.cents))
          : 0;
  return Math.min(wanted, remaining);
}

export function refundStatusFor(paidCents: number, refundedCents: number): "refunded" | "partial_refund" | "no_refund" {
  if (refundedCents <= 0) return "no_refund";
  return refundedCents >= paidCents ? "refunded" : "partial_refund";
}

// Refunds a booking payment per the chosen mode. Stripe's fee comes from
// the charge's balance transaction; if it can't be read, minus-fee refunds
// in full rather than guessing (never under-refund on a lookup failure).
export async function refundBookingPayment(
  paymentIntentId: string,
  mode: RefundMode,
): Promise<{ refundedCents: number; feeCents: number; paidCents: number }> {
  const stripe = getStripeClient();
  const intent = await stripe.paymentIntents.retrieve(paymentIntentId, {
    expand: ["latest_charge.balance_transaction"],
  });
  const paidCents = intent.amount_received;
  const charge = typeof intent.latest_charge === "object" ? intent.latest_charge : null;
  const balance = charge && typeof charge.balance_transaction === "object" ? charge.balance_transaction : null;
  const feeCents = balance ? balance.fee : 0;
  if (!balance && mode.type === "minus_fee") console.error(`No balance transaction for ${paymentIntentId}; refunding in full.`);

  const amount = refundAmountCents(mode, paidCents, feeCents, charge?.amount_refunded ?? 0);
  if (amount === 0) return { refundedCents: 0, feeCents, paidCents };
  const refund = await stripe.refunds.create({ payment_intent: paymentIntentId, amount });
  return { refundedCents: refund.amount ?? amount, feeCents, paidCents };
}

// Refunds a booking payment minus Stripe's actual processing fee for that
// charge. If the fee can't be read (no balance transaction yet), refunds in
// full rather than guessing — never under-refund on a lookup failure.
export async function refundMinusProcessingFee(
  paymentIntentId: string,
): Promise<{ refundedCents: number; feeCents: number; paidCents: number }> {
  return refundBookingPayment(paymentIntentId, { type: "minus_fee" });
}
