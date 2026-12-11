// Domain logic for Stripe webhook events touching the `invoices` table —
// kept out of app/api/webhooks/stripe-invoices/route.ts so that route
// stays a thin, signature-verified dispatcher, matching
// lib/bookingsWebhook.ts's split from app/api/webhooks/stripe-bookings/route.ts.

import type Stripe from "stripe";
import { getSupabaseClient } from "@/lib/supabase";
import { lineBookingsFromMetadata } from "@/lib/invoices";
import type { PendingBooking } from "@/lib/directInvoices";
import { bookInvoiceLines, recordBookingsPaid } from "@/lib/invoiceBookings";

export async function handleInvoicePaid(invoice: Stripe.Invoice): Promise<{ retry: boolean }> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from("invoices")
    .update({ status: "paid" })
    .eq("stripe_invoice_id", invoice.id)
    .select("id, booking_id, client_name, client_email, hosted_invoice_url")
    .maybeSingle();
  if (error) {
    console.error("Failed to mark invoice paid:", error);
    return { retry: true };
  }
  if (!data) {
    console.error("No local invoice row found for stripe_invoice_id:", invoice.id);
    return { retry: false };
  }

  // Record payment on the admin-invoiced booking(s). The `.is(null)` guard
  // makes a redelivered event a no-op. A failed lookup asks Stripe to
  // redeliver (every step of this handler is safe to repeat) rather than
  // guessing which bookings were paid.
  const paymentRecorded = await recordBookingsPaid(supabase, data.id, data.booking_id, invoice.amount_paid, "stripe");

  // Bookings deferred until payment ride along in this invoice's Stripe
  // metadata (see lib/invoices.ts's createInvoice): one per dated line item
  // with a start time and appointment type. The pendingBooking* keys are the
  // retired "Create new" mode's — no longer written, but still read so any
  // such invoice sent before it was removed still books when paid (skipped
  // once invoices.booking_id is linked, as before).
  const meta = invoice.metadata;
  const pending: PendingBooking[] = [];
  const { lineBookings, clientPhone, notes, location } = lineBookingsFromMetadata(meta);
  if (!data.booking_id && meta?.pendingBookingAppointmentTypeId) {
    pending.push({
      appointmentTypeId: meta.pendingBookingAppointmentTypeId,
      date: meta.pendingBookingDate,
      startTime: meta.pendingBookingStartTime,
      clientPhone: meta.pendingBookingClientPhone ?? "",
      notes: meta.pendingBookingNotes ?? "",
      location,
    });
  }
  for (const lineBooking of lineBookings) {
    pending.push({ ...lineBooking, clientPhone, notes, location });
  }
  if (pending.length === 0) {
    return { retry: !paymentRecorded };
  }
  await bookInvoiceLines(supabase, data, pending, {
    amountPaidCents: invoice.amount_paid,
    invoiceNumber: invoice.number ?? null,
    location,
  });
  return { retry: !paymentRecorded };
}

export async function handleInvoiceVoided(invoice: Stripe.Invoice): Promise<{ retry: boolean }> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from("invoices")
    .update({ status: "void" })
    .eq("stripe_invoice_id", invoice.id)
    .select("id")
    .maybeSingle();
  if (error) {
    console.error("Failed to mark invoice void:", error);
    return { retry: true };
  }
  if (!data) {
    console.error("No local invoice row found for stripe_invoice_id:", invoice.id);
    return { retry: false };
  }
  return { retry: false };
}

export async function handleInvoiceMarkedUncollectible(invoice: Stripe.Invoice): Promise<{ retry: boolean }> {
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from("invoices")
    .update({ status: "uncollectible" })
    .eq("stripe_invoice_id", invoice.id)
    .select("id")
    .maybeSingle();
  if (error) {
    console.error("Failed to mark invoice uncollectible:", error);
    return { retry: true };
  }
  if (!data) {
    console.error("No local invoice row found for stripe_invoice_id:", invoice.id);
    return { retry: false };
  }
  return { retry: false };
}
