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

// Refunds a booking payment minus Stripe's actual processing fee for that
// charge. If the fee can't be read (no balance transaction yet), refunds in
// full rather than guessing — never under-refund on a lookup failure.
export async function refundMinusProcessingFee(
  paymentIntentId: string,
): Promise<{ refundedCents: number; feeCents: number; paidCents: number }> {
  const stripe = getStripeClient();
  const intent = await stripe.paymentIntents.retrieve(paymentIntentId, {
    expand: ["latest_charge.balance_transaction"],
  });
  const paidCents = intent.amount_received;
  const charge = typeof intent.latest_charge === "object" ? intent.latest_charge : null;
  const balance = charge && typeof charge.balance_transaction === "object" ? charge.balance_transaction : null;
  const feeCents = balance ? balance.fee : 0;
  if (!balance) console.error(`No balance transaction for ${paymentIntentId}; refunding in full.`);

  const amount = refundAfterFeeCents(paidCents, feeCents);
  if (amount === 0) return { refundedCents: 0, feeCents, paidCents };
  const refund = await stripe.refunds.create({ payment_intent: paymentIntentId, amount });
  return { refundedCents: refund.amount ?? amount, feeCents, paidCents };
}
