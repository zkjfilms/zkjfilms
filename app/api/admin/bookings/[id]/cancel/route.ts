import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { refundBookingPayment, type RefundMode } from "@/lib/stripe";
import { voidUnsignedDocuments } from "@/lib/documents/delivery";
import { sendBookingCanceledEmail } from "@/lib/email";
import { voidOpenInvoicesForBooking } from "@/lib/adminBookingInvoice";
import { deleteGoogleCalendarEvent } from "@/lib/googleCalendar";
import { broadcastBookingChange } from "@/lib/realtimeBroadcast";
import { utcIsoToBusinessDate } from "@/lib/scheduling";
import { withEmailRefs } from "@/lib/emailLog";
import { recordCancellation, type RefundOutcome } from "@/lib/bookingActivity";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { id } = await params;

  const raw = (await request.json().catch(() => ({}))) as Record<string, unknown> | null;
  const body = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  for (const key of ["sendEmail", "refund", "series"]) {
    if (key in body && typeof body[key] !== "boolean") {
      return Response.json({ error: "Invalid request." }, { status: 400 });
    }
  }
  const sendEmail = body.sendEmail === true;
  const series = body.series === true;
  // refundMode: "full" | "minus_fee" | "custom" | "none". The older boolean
  // `refund` still means full/none.
  let refundMode: RefundMode;
  if ("refundMode" in body) {
    const m = body.refundMode;
    if (m === "full" || m === "minus_fee" || m === "none") refundMode = { type: m };
    else if (m === "custom") {
      const cents = body.refundCents;
      if (typeof cents !== "number" || !Number.isInteger(cents) || cents <= 0) {
        return Response.json({ error: "Enter a refund amount." }, { status: 400 });
      }
      if (series) {
        return Response.json({ error: "A custom refund amount applies to one booking; cancel the series with full, minus-fee or no refund." }, { status: 400 });
      }
      refundMode = { type: "custom", cents };
    } else return Response.json({ error: "Invalid refund option." }, { status: 400 });
  } else refundMode = { type: body.refund === true ? "full" : "none" };

  const supabase = getSupabaseClient();
  const { data: booking, error: loadError } = await supabase
    .from("bookings")
    .select("*, appointment_types(name, duration_minutes)")
    .eq("id", id)
    .maybeSingle();
  if (loadError || !booking) {
    return Response.json({ error: "Booking not found." }, { status: 404 });
  }
  if (booking.status !== "confirmed") {
    return Response.json({ error: "This booking is already canceled." }, { status: 409 });
  }

  const nowIso = new Date().toISOString();
  const targets = [booking];
  if (series && booking.series_id) {
    const { data: others, error: seriesError } = await supabase
      .from("bookings")
      .select("*, appointment_types(name, duration_minutes)")
      .eq("series_id", booking.series_id)
      .eq("status", "confirmed")
      .gte("start_time", nowIso)
      .neq("id", id)
      .order("start_time", { ascending: true });
    if (seriesError) {
      console.error("admin cancel series lookup failed:", seriesError);
      return Response.json({ error: "Something went wrong." }, { status: 500 });
    }
    targets.push(...(others ?? []));
  }

  const canceledIds: string[] = [];
  const refundErrors: { id: string; error: string }[] = [];
  const invoiceErrors: { id: string; error: string }[] = [];
  let emailsSent = 0;

  for (const target of targets) {
    const { data: flipped, error: updateError } = await supabase
      .from("bookings")
      .update({ status: "canceled", canceled_at: nowIso, canceled_by: "admin" })
      .eq("id", target.id)
      .eq("status", "confirmed")
      .select("id");
    if (updateError) {
      console.error(`admin cancel update failed for ${target.id}:`, updateError);
      if (target.id === id) {
        return Response.json({ error: "Something went wrong." }, { status: 500 });
      }
      continue;
    }
    if (!flipped || flipped.length === 0) {
      if (target.id === id) {
        return Response.json({ error: "This booking is already canceled." }, { status: 409 });
      }
      continue;
    }
    canceledIds.push(target.id);

    if (target.google_event_id) {
      try {
        await deleteGoogleCalendarEvent(target.google_event_id);
      } catch (err) {
        console.error(`Google Calendar delete failed for booking ${target.id}:`, err);
      }
    }

    let refundedCents: number | null = null;
    let feeCents: number | null = null;
    let paidCents: number | null = null;
    let outcome: RefundOutcome = { kind: "none" };
    if (refundMode.type !== "none" && target.payment_intent_id) {
      try {
        const r = await refundBookingPayment(target.payment_intent_id, refundMode);
        outcome = { kind: "refunded", ...r, feeCents: refundMode.type === "minus_fee" ? r.feeCents : null };
        refundedCents = r.refundedCents || null;
        paidCents = r.paidCents;
        feeCents = refundMode.type === "minus_fee" ? r.feeCents || null : null;
      } catch (err) {
        console.error(`Refund failed for booking ${target.id}, needs manual follow-up:`, err);
        const message = err instanceof Error ? err.message : "Refund failed.";
        refundErrors.push({ id: target.id, error: message });
        outcome = { kind: "failed", error: message };
      }
    }
    await recordCancellation({
      bookingId: target.id,
      actor: "admin",
      startTime: target.start_time,
      hadPayment: Boolean(target.payment_intent_id),
      refund: outcome,
    });

    if (sendEmail && target.client_email) {
      try {
        const result = await withEmailRefs({ bookingId: target.id }, () =>
          sendBookingCanceledEmail({ booking: target, refundedCents, feeCents, paidCents }),
        );
        if (result.ok) emailsSent += 1;
        else console.error(`Cancel email failed for booking ${target.id}:`, result.error);
      } catch (err) {
        console.error(`Cancel email failed for booking ${target.id}:`, err);
      }
    }

    try {
      await broadcastBookingChange({ date: utcIsoToBusinessDate(target.start_time) });
    } catch (err) {
      console.error("Booking broadcast failed:", err);
    }
  }

  // A canceled booking's open invoice must not stay payable — unless it
  // still bills another confirmed session. Runs after every flip above so
  // an invoice shared by sessions all canceled in this request is voided.
  for (const canceledId of canceledIds) {
    await voidUnsignedDocuments(canceledId);
    for (const error of await voidOpenInvoicesForBooking(supabase, canceledId)) {
      invoiceErrors.push({ id: canceledId, error });
    }
  }

  return Response.json({ ok: true, canceledIds, emailsSent, refundErrors, invoiceErrors });
}
