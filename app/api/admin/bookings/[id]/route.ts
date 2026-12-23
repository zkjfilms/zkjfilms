import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { isRealDate, isRealTime, parseAdminBookingUpdate, timeToMinutes } from "@/lib/adminBooking";
import { findAdminBookingClashes } from "@/lib/adminBookingClashes";
import { voidUnsignedDocuments } from "@/lib/documents/delivery";
import { findCoveringInvoice, loadDayContext } from "@/lib/adminBookingQuery";
import { sendBookingRescheduledEmail } from "@/lib/email";
import { deleteGoogleCalendarEvent, pushBookingToGoogleCalendar } from "@/lib/googleCalendar";
import { broadcastBookingChange } from "@/lib/realtimeBroadcast";
import { businessLocalToUtcIso, utcIsoToBusinessDate } from "@/lib/scheduling";
import { withEmailRefs } from "@/lib/emailLog";
import { recordReschedule } from "@/lib/bookingActivity";
import { logActivity } from "@/lib/activityLog";
import { oneRel } from "@/lib/relations";

const INVALID_TIME = "Please enter a valid date and time.";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { id } = await params;

  const body = parseAdminBookingUpdate(await request.json().catch(() => null));
  if ("error" in body) {
    return Response.json({ error: body.error }, { status: 400 });
  }
  if (body.time && (!isRealDate(body.time.date) || !isRealTime(body.time.startTime) || !isRealTime(body.time.endTime))) {
    return Response.json({ error: INVALID_TIME }, { status: 400 });
  }

  const supabase = getSupabaseClient();
  const { data: booking, error: loadError } = await supabase
    .from("bookings")
    .select("*, appointment_types(name, duration_minutes, booking_document)")
    .eq("id", id)
    .maybeSingle();
  if (loadError || !booking) {
    return Response.json({ error: "Booking not found." }, { status: 404 });
  }
  if (booking.status !== "confirmed") {
    return Response.json({ error: "Only confirmed bookings can be edited." }, { status: 409 });
  }
  if (body.payment !== undefined && booking.payment_method === "stripe") {
    return Response.json({ error: "Stripe payments can't be changed here." }, { status: 400 });
  }
  if (body.payment) {
    // Recording a payment while an invoice is still payable would let the
    // client pay twice.
    let covering: Awaited<ReturnType<typeof findCoveringInvoice>>;
    try {
      covering = await findCoveringInvoice(supabase, booking.id);
    } catch (err) {
      console.error("admin booking invoice lookup failed:", err);
      return Response.json({ error: "Something went wrong." }, { status: 500 });
    }
    if (covering?.status === "open") {
      return Response.json(
        { error: "This booking has an open invoice — void it first or wait for payment." },
        { status: 409 },
      );
    }
  }

  let newTypeDocument: string | null = null;
  if (body.appointmentTypeId) {
    const { data: type } = await supabase
      .from("appointment_types")
      .select("id, booking_document")
      .eq("id", body.appointmentTypeId)
      .maybeSingle();
    if (!type) {
      return Response.json({ error: "Appointment type not found." }, { status: 404 });
    }
    newTypeDocument = (type.booking_document as string | null) ?? null;
  }

  if (body.time) {
    let ctx: Awaited<ReturnType<typeof loadDayContext>>;
    try {
      ctx = await loadDayContext(body.time.date);
    } catch (err) {
      console.error("admin booking day context failed:", err);
      return Response.json({ error: "Couldn't check availability." }, { status: 500 });
    }
    const result = findAdminBookingClashes({
      startMinutes: timeToMinutes(body.time.startTime),
      endMinutes: timeToMinutes(body.time.endTime),
      ...ctx,
      ignoreBookingId: id,
      now: new Date(),
    });
    if (result.conflicts.length > 0) {
      const list = result.conflicts
        .map((c) => `${c.clientName}'s booking (${c.timeRange})`)
        .join(", ");
      return Response.json({ error: `That time overlaps ${list}.`, conflicts: result.conflicts }, { status: 409 });
    }
    if (result.warnings.length > 0 && !body.force) {
      return Response.json(
        { needsConfirmation: true, warnings: [{ date: body.time.date, warnings: result.warnings }] },
        { status: 409 },
      );
    }
  }

  const update: Record<string, unknown> = {};
  if (body.clientName !== undefined) update.client_name = body.clientName;
  if (body.clientEmail !== undefined) update.client_email = body.clientEmail;
  if (body.clientPhone !== undefined) update.client_phone = body.clientPhone;
  if (body.notes !== undefined) update.notes = body.notes;
  if (body.internalNotes !== undefined) update.internal_notes = body.internalNotes;
  if (body.appointmentTypeId !== undefined) update.appointment_type_id = body.appointmentTypeId;
  if (body.time) {
    update.start_time = businessLocalToUtcIso(body.time.date, body.time.startTime);
    update.end_time = businessLocalToUtcIso(body.time.date, body.time.endTime);
    // New time, new reminder: the cron only sends while this is null.
    update.reminder_sent_at = null;
    update.release_alert_sent_at = null;
  }
  if (body.payment === null) {
    update.amount_paid_cents = null;
    update.payment_method = null;
  } else if (body.payment) {
    update.amount_paid_cents = body.payment.amountCents;
    update.payment_method = body.payment.method;
  }

  if (Object.keys(update).length === 0) {
    return Response.json({ ok: true, booking, emailSent: false });
  }

  const { data: updated, error: updateError } = await supabase
    .from("bookings")
    .update(update)
    .eq("id", id)
    .eq("status", "confirmed")
    .select("*, appointment_types(name)")
    .maybeSingle();
  if (updateError || !updated) {
    if (updateError?.code === "23P01") {
      return Response.json(
        { error: "That time was just booked by someone else. Pick another time." },
        { status: 409 },
      );
    }
    if (!updateError) {
      return Response.json({ error: "Only confirmed bookings can be edited." }, { status: 409 });
    }
    console.error("admin booking update failed:", updateError);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }

  // New time: partner copies get a fresh signing reminder too.
  if (body.time) {
    const { error: resetError } = await supabase
      .from("contracts")
      .update({ reminder_sent_at: null })
      .eq("booking_id", id)
      .eq("signed", false);
    if (resetError) console.error("admin booking update: partner reminder reset failed:", resetError);
  }

  // Hard rule: a booking whose type has no (or a different) document must not
  // keep an unsigned one of the old kind around to be sent or reminded about.
  if (body.appointmentTypeId !== undefined && body.appointmentTypeId !== booking.appointment_type_id) {
    type DocRel = { booking_document?: string | null };
    const oldDocument = oneRel(booking.appointment_types as DocRel | DocRel[] | null)?.booking_document ?? null;
    if (oldDocument !== newTypeDocument) {
      try {
        await voidUnsignedDocuments(id);
      } catch (err) {
        console.error(`Failed to void documents after type change on booking ${id}:`, err);
      }
    }
  }

  const timeChanged = Boolean(body.time);
  const calendarRelevant =
    timeChanged ||
    (body.appointmentTypeId !== undefined && body.appointmentTypeId !== booking.appointment_type_id) ||
    (body.clientName !== undefined && body.clientName !== booking.client_name);

  if (calendarRelevant) {
    try {
      if (booking.google_event_id) await deleteGoogleCalendarEvent(booking.google_event_id);
    } catch (err) {
      console.error(`Google Calendar delete failed for booking ${id}:`, err);
    }
    try {
      const eventId = await pushBookingToGoogleCalendar(updated);
      if (eventId) {
        await supabase.from("bookings").update({ google_event_id: eventId }).eq("id", id);
      }
    } catch (err) {
      console.error(`Google Calendar push failed for booking ${id}:`, err);
    }
  }

  if (timeChanged) {
    await recordReschedule({ bookingId: id, actor: "admin", fromStart: booking.start_time, toStart: updated.start_time });
  }
  const edited = [
    body.clientName !== undefined && body.clientName !== booking.client_name && "name",
    body.clientEmail !== undefined && body.clientEmail !== booking.client_email && "email",
    body.clientPhone !== undefined && body.clientPhone !== booking.client_phone && "phone",
    body.appointmentTypeId !== undefined && body.appointmentTypeId !== booking.appointment_type_id && "session type",
    body.payment !== undefined && "payment",
  ].filter(Boolean) as string[];
  if (edited.length > 0) {
    await logActivity({ bookingId: id, actor: "admin", kind: "edited", summary: `You changed: ${edited.join(", ")}` });
  }

  let emailSent = false;
  if (timeChanged && body.sendEmail && updated.client_email) {
    try {
      const result = await withEmailRefs({ bookingId: id }, () => sendBookingRescheduledEmail(updated));
      emailSent = result.ok;
      if (!result.ok) console.error("Reschedule email failed:", result.error);
    } catch (err) {
      console.error("Reschedule email failed:", err);
    }
  }

  const oldDate = utcIsoToBusinessDate(booking.start_time);
  const newDate = utcIsoToBusinessDate(updated.start_time);
  for (const d of new Set([oldDate, newDate])) {
    try {
      await broadcastBookingChange({ date: d });
    } catch (err) {
      console.error("Booking broadcast failed:", err);
    }
  }

  return Response.json({ ok: true, booking: updated, emailSent });
}
