// Booking-on-payment logic shared by the Stripe invoice webhook and direct
// (non-Stripe) invoices: creates the deferred bookings an invoice billed,
// records the payment on them, and undoes that for direct invoices.

import type { getSupabaseClient } from "@/lib/supabase";
import { businessLocalToUtcIso, addMinutesToTime } from "@/lib/scheduling";
import { pushBookingToGoogleCalendar } from "@/lib/googleCalendar";
import { broadcastBookingChange } from "@/lib/realtimeBroadcast";
import { sendInvoiceBookingsConfirmedEmail, sendInvoiceBookingConflictEmail } from "@/lib/email";
import { allocateInvoicePayment } from "@/lib/adminBooking";
import type { PendingBooking } from "@/lib/directInvoices";
import { withEmailRefs } from "@/lib/emailLog";

export type InvoiceBookingTarget = {
  id: string;
  booking_id: string | null;
  client_name: string;
  client_email: string;
  hosted_invoice_url: string | null;
};

type BookingRow = {
  id: string;
  client_name: string;
  client_email: string;
  start_time: string;
  end_time: string;
  booking_token: string;
  notes: string | null;
};

// Creates (or recovers, on redelivery) one deferred booking for a paid
// invoice and pushes it to Google Calendar. Returns null when the
// reservation couldn't be made — the caller flags the invoice. The client
// confirmation is sent once by the caller, covering every booking.
async function createDeferredBooking(
  supabase: ReturnType<typeof getSupabaseClient>,
  invoiceRow: InvoiceBookingTarget,
  pending: PendingBooking,
): Promise<{ booking: BookingRow; typeName: string; created: boolean } | null> {
  const { data: type } = await supabase
    .from("appointment_types")
    .select("id, name, duration_minutes")
    .eq("id", pending.appointmentTypeId)
    .maybeSingle();

  // Any failure past this point — most likely the database's exclusion
  // constraint rejecting an overlapping booking because someone else took
  // the slot while this invoice sat unpaid, but a deleted appointment type
  // or any other insert error is treated the same way — means the payment
  // is real but the reservation isn't. Flag it for the admin rather than
  // retrying: this is a terminal state for a human to resolve (a new time,
  // a refund), not a transient failure Stripe redelivery would fix.
  if (!type) {
    console.error("Deferred booking creation failed: appointment type not found for invoice", invoiceRow.id);
    return null;
  }

  const endTime = addMinutesToTime(pending.startTime, type.duration_minutes);
  // addMinutesToTime doesn't wrap past midnight, and businessLocalToUtcIso
  // throws on "25:00" — the admin route rejects these up front, but don't
  // let a bad value crash the whole webhook.
  if (Number(endTime.split(":")[0]) >= 24) {
    console.error("Deferred booking creation failed: session runs past midnight for invoice", invoiceRow.id);
    return null;
  }
  const startIso = businessLocalToUtcIso(pending.date, pending.startTime);
  const endIso = businessLocalToUtcIso(pending.date, endTime);

  // Redelivery guard: invoices.booking_id only gets linked *after* an
  // insert succeeds, and line bookings are never linked at all, so Stripe's
  // at-least-once redelivery of this same invoice.paid event can land here
  // again for a booking this webhook already created. Without this check,
  // the retry would hit the exclusion constraint against that booking and
  // wrongly report a real conflict. A confirmed booking already matching
  // this exact appointment/time/client is that prior success, not a
  // stranger's booking — recover it instead of re-inserting.
  const { data: existingBooking } = await supabase
    .from("bookings")
    .select()
    .eq("appointment_type_id", type.id)
    .eq("start_time", startIso)
    .eq("end_time", endIso)
    .eq("client_email", invoiceRow.client_email)
    .eq("status", "confirmed")
    .maybeSingle();

  if (existingBooking) {
    console.error(
      "Recovered a booking already created by a prior run of this webhook for invoice",
      invoiceRow.id,
      "— skipping its calendar push and confirmation email.",
    );
    // A recovered booking already went through the calendar push and
    // confirmation email on the run that actually created it — redoing
    // either here would double-book the calendar event or re-notify the
    // client for no reason.
    return { booking: existingBooking, typeName: type.name, created: false };
  }

  const { data: booking, error: insertError } = await supabase
    .from("bookings")
    .insert({
      appointment_type_id: type.id,
      client_name: invoiceRow.client_name,
      client_email: invoiceRow.client_email,
      client_phone: pending.clientPhone || null,
      start_time: startIso,
      end_time: endIso,
      status: "confirmed",
      notes: pending.notes || null,
    })
    .select()
    .single();
  if (insertError || !booking) {
    console.error("Deferred booking creation failed for invoice", invoiceRow.id, insertError);
    return null;
  }

  try {
    const eventId = await pushBookingToGoogleCalendar({
      ...booking,
      appointment_types: { name: type.name },
      location: pending.location,
    });
    if (eventId) {
      const { error: eventIdError } = await supabase
        .from("bookings")
        .update({ google_event_id: eventId })
        .eq("id", booking.id);
      if (eventIdError) {
        console.error("Failed to save google_event_id for booking", booking.id, eventIdError);
      }
    }
  } catch (err) {
    console.error("Google Calendar push failed (booking still created):", err);
  }

  await broadcastBookingChange({ date: pending.date });

  return { booking, typeName: type.name, created: true };
}

export async function bookInvoiceLines(
  supabase: ReturnType<typeof getSupabaseClient>,
  invoice: InvoiceBookingTarget,
  pending: PendingBooking[],
  receipt: { amountPaidCents: number; invoiceNumber: string | null; location: string },
): Promise<void> {
  const booked: { booking: BookingRow; typeName: string; created: boolean }[] = [];
  let anyFailed = false;
  for (const p of pending) {
    let result: Awaited<ReturnType<typeof createDeferredBooking>> = null;
    try {
      result = await createDeferredBooking(supabase, invoice, p);
    } catch (err) {
      console.error("Deferred booking creation threw for invoice", invoice.id, err);
    }
    if (result) booked.push(result);
    else anyFailed = true;
  }

  // One confirmation covering every booking this run actually created —
  // recovered ones were confirmed on the run that created them.
  const newlyBooked = booked.filter((b) => b.created);
  if (newlyBooked.length > 0) {
    const confirmEmail = await withEmailRefs({ invoiceId: invoice.id, bookingId: newlyBooked[0]?.booking.id ?? null }, () =>
      sendInvoiceBookingsConfirmedEmail({
      clientName: invoice.client_name,
      clientEmail: invoice.client_email,
      bookings: newlyBooked.map((b) => ({ ...b.booking, appointment_types: null, typeName: b.typeName })),
      location: receipt.location,
      amountPaidCents: receipt.amountPaidCents,
      invoiceNumber: receipt.invoiceNumber,
    }),
    );
    if (!confirmEmail.ok) {
      console.error("Booking-confirmed email failed (bookings still created):", confirmEmail.error);
    }
  }

  if (anyFailed) {
    const { error: conflictFlagError } = await supabase
      .from("invoices")
      .update({ booking_conflict: true })
      .eq("id", invoice.id);
    if (conflictFlagError) {
      console.error("Failed to set booking_conflict flag for invoice", invoice.id, conflictFlagError);
    }
    const conflictEmail = await sendInvoiceBookingConflictEmail({
      clientName: invoice.client_name,
      clientEmail: invoice.client_email,
      hostedInvoiceUrl: invoice.hosted_invoice_url ?? "",
    });
    if (!conflictEmail.ok) {
      console.error("Booking-conflict admin notification failed:", conflictEmail.error);
    }
  }

  // invoices.booking_id holds a single booking, so a multi-booking invoice
  // links the first one; the rest are still real bookings on the calendar.
  if (!invoice.booking_id && booked.length > 0) {
    const { error: linkError } = await supabase
      .from("invoices")
      .update({ booking_id: booked[0].booking.id })
      .eq("id", invoice.id);
    if (linkError) {
      console.error("Failed to link booking_id for invoice", invoice.id, linkError);
    }
  }
}

// Marks paid exactly the bookings this invoice billed (bookings.invoice_id
// — set on every session when the invoice is created), splitting the paid
// total across the still-unpaid ones with any remainder on the earliest.
// Invoices that predate that column, or were linked from the general
// invoices page, have no such bookings: the whole amount goes on the
// invoices.booking_id booking, as before. Every write is guarded by
// `.is("amount_paid_cents", null)`, so a redelivered event is a no-op.
// Returns false only when the lookup failed (nothing was written).
export async function recordBookingsPaid(
  supabase: ReturnType<typeof getSupabaseClient>,
  invoiceId: string,
  linkedBookingId: string | null,
  amountPaidCents: number,
  method: string,
): Promise<boolean> {
  const { data: billed, error } = await supabase
    .from("bookings")
    .select("id, start_time, amount_paid_cents")
    .eq("invoice_id", invoiceId);
  if (error) {
    console.error(`Billed-bookings lookup failed for invoice ${invoiceId}:`, error);
    return false;
  }

  let allocations: { id: string; amountCents: number }[];
  if ((billed ?? []).length > 0) {
    const unpaid = (billed ?? []).filter((b) => b.amount_paid_cents === null);
    allocations = allocateInvoicePayment(unpaid, amountPaidCents);
  } else if (linkedBookingId) {
    allocations = [{ id: linkedBookingId, amountCents: amountPaidCents }];
  } else {
    return true;
  }

  for (const { id, amountCents } of allocations) {
    const { error: payError } = await supabase
      .from("bookings")
      .update({ amount_paid_cents: amountCents, payment_method: method })
      .eq("id", id)
      .is("amount_paid_cents", null);
    if (payError) {
      console.error(`Failed to record invoice payment on booking ${id}:`, payError);
    }
  }
  return true;
}

// Undo for a direct invoice that drops back below paid in full: clears the
// amount recordBookingsPaid put on the bookings this invoice billed (or its
// legacy linked booking). Stripe-paid bookings are never touched.
export async function clearBookingsPaid(
  supabase: ReturnType<typeof getSupabaseClient>,
  invoiceId: string,
  linkedBookingId: string | null,
): Promise<void> {
  const { data: billed, error } = await supabase.from("bookings").select("id").eq("invoice_id", invoiceId);
  if (error) {
    console.error(`Billed-bookings lookup failed for invoice ${invoiceId}:`, error);
    return;
  }
  const ids = (billed ?? []).map((b) => b.id as string);
  if (ids.length === 0 && linkedBookingId) ids.push(linkedBookingId);
  if (ids.length === 0) return;
  const { error: clearError } = await supabase
    .from("bookings")
    .update({ amount_paid_cents: null, payment_method: null })
    .in("id", ids)
    .neq("payment_method", "stripe");
  if (clearError) console.error(`Failed to clear payment on invoice ${invoiceId}'s bookings:`, clearError);
}
