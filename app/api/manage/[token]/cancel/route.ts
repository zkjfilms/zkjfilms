import { getSupabaseClient } from "@/lib/supabase";
import { sendBookingCanceledEmail, notifyOwner } from "@/lib/email";
import { refundMinusProcessingFee } from "@/lib/stripe";
import { voidUnsignedDocuments } from "@/lib/documents/delivery";
import { voidOpenInvoicesForBooking } from "@/lib/adminBookingInvoice";
import { deleteGoogleCalendarEvent } from "@/lib/googleCalendar";
import { broadcastBookingChange } from "@/lib/realtimeBroadcast";
import { utcIsoToBusinessDate } from "@/lib/scheduling";
import { withEmailRefs } from "@/lib/emailLog";
import { recordCancellation, type RefundOutcome } from "@/lib/bookingActivity";

export async function POST(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const supabase = getSupabaseClient();

  const { data: booking, error } = await supabase
    .from("bookings")
    .select("*, appointment_types(name)")
    .eq("booking_token", token)
    .eq("status", "confirmed")
    .maybeSingle();

  if (error || !booking) {
    return Response.json({ error: "Booking not found." }, { status: 404 });
  }

  const { data: limits } = await supabase.from("scheduling_limits").select("cancel_reschedule_notice_hours").single();
  const noticeHours = limits?.cancel_reschedule_notice_hours ?? 24;
  const hoursUntil = (new Date(booking.start_time).getTime() - Date.now()) / (1000 * 60 * 60);
  if (hoursUntil < noticeHours) {
    return Response.json({ error: "This booking is too close to cancel online — please contact us directly." }, { status: 403 });
  }

  const { data: flipped, error: updateError } = await supabase
    .from("bookings")
    .update({ status: "canceled", canceled_at: new Date().toISOString(), canceled_by: "client" })
    .eq("id", booking.id)
    .eq("status", "confirmed")
    .select("id")
    .maybeSingle();
  if (updateError) {
    console.error("Cancellation update failed:", updateError);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
  // A second request (two tabs, a retry) lost the race: the first one is
  // already refunding and emailing, so do nothing more.
  if (!flipped) return Response.json({ ok: true });

  if (booking.google_event_id) {
    try {
      await deleteGoogleCalendarEvent(booking.google_event_id);
    } catch (err) {
      // Never let a Calendar failure skip the refund below — the status
      // flip has already committed, so bailing out here would strand a
      // paid booking with no refund and no notification to either side.
      console.error(`Google Calendar delete failed for booking ${booking.id} (cancellation still proceeding):`, err);
    }
  }

  await voidUnsignedDocuments(booking.id);

  // An open invoice on a canceled booking must not stay payable. Non-fatal
  // (the cancellation has committed); failures are logged inside.
  const invoiceErrors = await voidOpenInvoicesForBooking(supabase, booking.id);
  if (invoiceErrors.length > 0) {
    console.error(`Open invoice void failed for canceled booking ${booking.id}:`, invoiceErrors);
  }

  // Note: this does NOT touch discount_codes.redemption_count. Canceling
  // (and refunding, below) a booking that used a discount code does not
  // release that code's redemption — a max_redemptions: 1 code stays spent
  // even if the underlying booking is fully refunded. This is intentional
  // (matches how many real-world coupon systems treat a redeemed code as
  // consumed regardless of what happens to the purchase afterward), not an
  // oversight — confirmed with the business owner.
  // Self-cancels are refunded minus Stripe's processing fee, which Stripe
  // keeps on refunds (the FAQ and the cancel screen say so). Admin cancels
  // still refund in full.
  let refundedCents: number | null = null;
  let feeCents: number | null = null;
  let refundFailed = false;
  let outcome: RefundOutcome = { kind: "none" };
  if (booking.payment_intent_id) {
    try {
      const refund = await refundMinusProcessingFee(booking.payment_intent_id);
      refundedCents = refund.refundedCents || null;
      feeCents = refund.feeCents || null;
      outcome = { kind: "refunded", ...refund };
    } catch (err) {
      refundFailed = true;
      outcome = { kind: "failed", error: err instanceof Error ? err.message : "Refund failed." };
      // Cancellation always succeeds even if the refund call fails —
      // same non-negotiable rule as the previous booking system. Flagged
      // for manual follow-up via the admin day view, which shows every
      // canceled booking's payment_intent_id.
      console.error(`Refund failed for booking ${booking.id}, needs manual follow-up:`, err);
    }
  }

  await recordCancellation({
    bookingId: booking.id,
    actor: "client",
    startTime: booking.start_time,
    hadPayment: Boolean(booking.payment_intent_id),
    refund: outcome,
  });

  // The client gets a written confirmation of their own cancellation, and
  // the studio hears about it. Neither may fail the request.
  try {
    const result = await withEmailRefs({ bookingId: booking.id }, () =>
      sendBookingCanceledEmail({ booking, refundedCents, feeCents }),
    );
    if (!result.ok) console.error("Client cancel confirmation failed:", result.error);
  } catch (err) {
    console.error("Client cancel confirmation failed:", err);
  }
  await notifyOwner({ kind: "canceled", booking, refundedCents, refundFailed });

  await broadcastBookingChange({ date: utcIsoToBusinessDate(booking.start_time) });

  return Response.json({ ok: true });
}
