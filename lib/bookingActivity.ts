import { getSupabaseClient } from "@/lib/supabase";
import { formatCents, formatBusinessDateTime } from "@/lib/format";
import { refundStatusFor } from "@/lib/stripe";
import { logActivity, type ActivityActor } from "@/lib/activityLog";

export type RefundOutcome =
  | { kind: "none" } // no card payment, or "no refund" chosen
  | { kind: "refunded"; refundedCents: number; feeCents: number | null; paidCents: number }
  | { kind: "failed"; error: string };

// One-line description of a refund for the booking history.
export function describeRefund(outcome: RefundOutcome): string {
  if (outcome.kind === "none") return "no refund";
  if (outcome.kind === "failed") return "refund FAILED — issue it in Stripe";
  const kept = outcome.paidCents - outcome.refundedCents;
  if (outcome.refundedCents <= 0) return `no refund (${formatCents(outcome.paidCents)} kept)`;
  if (kept <= 0) return `refunded ${formatCents(outcome.refundedCents)} in full`;
  return outcome.feeCents && kept === outcome.feeCents
    ? `refunded ${formatCents(outcome.refundedCents)} (${formatCents(kept)} card fee kept)`
    : `refunded ${formatCents(outcome.refundedCents)} of ${formatCents(outcome.paidCents)}`;
}

// Stamps who canceled and the refund result on the booking, and adds a
// history entry. Best-effort: the cancellation itself already committed.
export async function recordCancellation(params: {
  bookingId: string;
  actor: Extract<ActivityActor, "client" | "admin">;
  startTime: string;
  hadPayment: boolean;
  refund: RefundOutcome;
}): Promise<void> {
  const { bookingId, actor, refund } = params;
  const update: Record<string, unknown> = { canceled_by: actor };
  if (params.hadPayment) {
    if (refund.kind === "failed") update.refund_status = "failed";
    else if (refund.kind === "refunded") {
      update.refund_status = refundStatusFor(refund.paidCents, refund.refundedCents);
      update.refund_amount_cents = refund.refundedCents;
      update.refund_fee_cents = refund.feeCents;
    } else update.refund_status = "no_refund";
  }
  try {
    const { error } = await getSupabaseClient().from("bookings").update(update).eq("id", bookingId);
    if (error) console.error(`Failed to record cancellation details for ${bookingId}:`, error);
  } catch (err) {
    console.error(`Failed to record cancellation details for ${bookingId}:`, err);
  }
  const who = actor === "client" ? "client" : "you";
  await logActivity({
    bookingId,
    actor,
    kind: "canceled",
    summary: `Canceled by ${who} (session was ${formatBusinessDateTime(params.startTime)})${
      params.hadPayment ? ` · ${describeRefund(refund)}` : ""
    }`,
    details: refund.kind === "refunded" ? { ...refund } : refund.kind === "failed" ? { error: refund.error } : null,
  });
}

export async function recordReschedule(params: {
  bookingId: string;
  actor: Extract<ActivityActor, "client" | "admin">;
  fromStart: string;
  toStart: string;
}): Promise<void> {
  if (params.fromStart === params.toStart) return;
  await logActivity({
    bookingId: params.bookingId,
    actor: params.actor,
    kind: "rescheduled",
    summary: `Rescheduled by ${params.actor === "client" ? "client" : "you"}: ${formatBusinessDateTime(
      params.fromStart,
    )} → ${formatBusinessDateTime(params.toStart)}`,
    details: { from: params.fromStart, to: params.toStart },
  });
}

// A client reschedule creates a new booking row (reschedule_booking RPC).
// Carry the old row's history and email log over so the booking keeps one
// continuous history in admin.
export async function carryHistoryToNewBooking(oldId: string, newId: string): Promise<void> {
  const supabase = getSupabaseClient();
  for (const table of ["activity_log", "email_log"] as const) {
    try {
      const { error } = await supabase.from(table).update({ booking_id: newId }).eq("booking_id", oldId);
      if (error) console.error(`Failed to carry ${table} from ${oldId} to ${newId}:`, error);
    } catch (err) {
      console.error(`Failed to carry ${table} from ${oldId} to ${newId}:`, err);
    }
  }
}
