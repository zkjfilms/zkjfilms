import { requireAdmin } from "@/lib/adminAccess";
import { markLeadsBooked } from "@/lib/leadsServer";
import { getSupabaseClient } from "@/lib/supabase";
import {
  parseAdminBookingPayload,
  timeToMinutes,
  isRealDate,
  isRealTime,
  seriesDates,
  paymentStatus,
  coveringInvoice,
  INVOICE_COVERAGE_SELECT,
  isUuid,
  sanitizeSearchQuery,
  type PaymentStatus,
} from "@/lib/adminBooking";
import { findAdminBookingClashes, type ClashWarning } from "@/lib/adminBookingClashes";
import { loadDayContext } from "@/lib/adminBookingQuery";
import { invoiceAdminBookings } from "@/lib/adminBookingInvoice";
import { deliverBookingDocument } from "@/lib/documents/delivery";
import { sendAdminBookingsConfirmedEmail } from "@/lib/email";
import { formatCents } from "@/lib/format";
import { pushBookingToGoogleCalendar } from "@/lib/googleCalendar";
import { broadcastBookingChange } from "@/lib/realtimeBroadcast";
import { businessLocalToUtcIso } from "@/lib/scheduling";
import { oneRel } from "@/lib/relations";
import { withEmailRefs } from "@/lib/emailLog";
import { logActivity } from "@/lib/activityLog";

const PAGE_SIZE = 50;
const INVALID_TIME = "Please enter a valid date and time.";

export async function POST(request: Request) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  const payload = parseAdminBookingPayload(await request.json().catch(() => null));
  if ("error" in payload) {
    return Response.json({ error: payload.error }, { status: 400 });
  }
  if (
    !isRealDate(payload.date) ||
    !isRealTime(payload.startTime) ||
    !isRealTime(payload.endTime) ||
    (payload.payment.kind === "invoice" && payload.payment.dueDate !== null && !isRealDate(payload.payment.dueDate))
  ) {
    return Response.json({ error: INVALID_TIME }, { status: 400 });
  }

  const supabase = getSupabaseClient();
  const { data: type, error: typeError } = await supabase
    .from("appointment_types")
    .select("id, name, duration_minutes, couples, booking_document")
    .eq("id", payload.appointmentTypeId)
    .maybeSingle();
  if (typeError || !type) {
    return Response.json({ error: "Appointment type not found." }, { status: 404 });
  }

  const dates = seriesDates(payload.date, payload.repeat);
  const startMinutes = timeToMinutes(payload.startTime);
  const endMinutes = timeToMinutes(payload.endTime);
  const now = new Date();

  const conflicts: { date: string; clientName: string; timeRange: string }[] = [];
  const warningsByDate: { date: string; warnings: ClashWarning[] }[] = [];
  for (const d of dates) {
    let ctx: Awaited<ReturnType<typeof loadDayContext>>;
    try {
      ctx = await loadDayContext(d);
    } catch (err) {
      console.error("admin booking day context failed:", err);
      return Response.json({ error: "Couldn't check availability." }, { status: 500 });
    }
    const result = findAdminBookingClashes({ startMinutes, endMinutes, ...ctx, now });
    for (const c of result.conflicts) {
      conflicts.push({ date: d, clientName: c.clientName, timeRange: c.timeRange });
    }
    if (result.warnings.length > 0) warningsByDate.push({ date: d, warnings: result.warnings });
  }

  if (conflicts.length > 0) {
    const list = conflicts.map((c) => `${c.clientName}'s booking on ${c.date} (${c.timeRange})`).join(", ");
    return Response.json({ error: `That time overlaps ${list}.`, conflicts }, { status: 409 });
  }
  if (warningsByDate.length > 0 && !payload.force) {
    return Response.json({ needsConfirmation: true, warnings: warningsByDate }, { status: 409 });
  }

  // Same stale-pending cleanup as the public booking route: an expired hold
  // that was never swept would still trip the exclusion constraint.
  for (const d of dates) {
    const startIso = businessLocalToUtcIso(d, payload.startTime);
    const endIso = businessLocalToUtcIso(d, payload.endTime);
    await supabase
      .from("bookings")
      .update({ status: "canceled" })
      .eq("status", "pending")
      .lt("pending_expires_at", new Date().toISOString())
      .lt("start_time", endIso)
      .gt("end_time", startIso);
  }

  const seriesId = dates.length > 1 ? crypto.randomUUID() : null;
  const rows = dates.map((d) => ({
    appointment_type_id: type.id,
    client_name: payload.clientName,
    client_email: payload.clientEmail,
    client_phone: payload.clientPhone,
    start_time: businessLocalToUtcIso(d, payload.startTime),
    end_time: businessLocalToUtcIso(d, payload.endTime),
    status: "confirmed" as const,
    source: "admin",
    notes: payload.notes,
    internal_notes: payload.internalNotes,
    series_id: seriesId,
    ...(type.couples && type.booking_document
      ? { partner_name: payload.partnerName, partner_email: payload.partnerEmail }
      : {}),
    ...(payload.payment.kind === "paid"
      ? { amount_paid_cents: payload.payment.amountCents, payment_method: payload.payment.method }
      : {}),
  }));

  const { data: inserted, error: insertError } = await supabase.from("bookings").insert(rows).select("*");
  if (insertError || !inserted) {
    if (insertError?.code === "23P01") {
      return Response.json(
        { error: "That time was just booked by someone else. Pick another time." },
        { status: 409 },
      );
    }
    console.error("admin bookings insert failed:", insertError);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
  const created = [...inserted].sort((a, b) => a.start_time.localeCompare(b.start_time));
  await markLeadsBooked(supabase, payload.clientEmail);

  let invoiceUrl: string | null = null;
  let invoiceError: string | null = null;
  // The parser rejects an invoice without an email; the check narrows the type.
  if (payload.payment.kind === "invoice" && payload.clientEmail) {
    const result = await invoiceAdminBookings({
      bookings: created.map((b) => ({
        id: b.id,
        start_time: b.start_time,
        end_time: b.end_time,
        typeName: type.name,
      })),
      clientName: payload.clientName,
      clientEmail: payload.clientEmail,
      clientPhone: payload.clientPhone,
      amountCentsEach: payload.payment.amountCents,
      dueDate: payload.payment.dueDate,
      provider: payload.payment.provider,
    });
    if (result.ok) invoiceUrl = result.hostedInvoiceUrl;
    else invoiceError = result.error;
  }

  for (const b of created) {
    await logActivity({ bookingId: b.id, actor: "admin", kind: "booked", summary: "Booked by you" });
  }

  let emailSent = false;
  const confirmTo = payload.clientEmail;
  if (payload.sendEmail && confirmTo) {
    try {
      const result = await withEmailRefs({ bookingId: created[0]?.id ?? null }, () => sendAdminBookingsConfirmedEmail({
        clientName: payload.clientName,
        clientEmail: confirmTo,
        bookings: created.map((b) => ({ ...b, typeName: type.name })),
        details:
          payload.payment.kind === "paid"
            ? [{ label: "Amount paid", value: formatCents(payload.payment.amountCents) }]
            : [],
      }));
      emailSent = result.ok;
      if (!result.ok) console.error("Admin booking confirmation email failed:", result.error);
    } catch (err) {
      console.error("Admin booking confirmation email failed:", err);
    }
  }

  // The first booking carries the document for the whole series.
  let document = { created: false, emailed: false, signed: false };
  try {
    // The partner's copy is emailed whenever the owner left "Send model
    // release" on, even if the client has no email.
    await deliverBookingDocument(created[0].id, { send: payload.sendDocument, sendPartner: payload.sendDocumentRequested });
    const { data: docs } = await supabase
      .from("contracts")
      .select("email_sent, signed")
      .eq("booking_id", created[0].id)
      .eq("signer_role", "primary")
      .is("voided_at", null)
      .limit(1);
    if (docs && docs.length > 0) {
      document = { created: true, emailed: docs[0].email_sent === true, signed: docs[0].signed === true };
    }
  } catch (err) {
    console.error("Admin booking document delivery failed:", err);
  }

  try {
    for (const b of created) {
      try {
        const eventId = await pushBookingToGoogleCalendar({ ...b, appointment_types: { name: type.name } });
        if (eventId) {
          await supabase.from("bookings").update({ google_event_id: eventId }).eq("id", b.id);
        }
      } catch (err) {
        console.error("Google Calendar push failed (booking still confirmed):", err);
      }
    }
    for (const d of new Set(dates)) {
      await broadcastBookingChange({ date: d });
    }
  } catch (err) {
    console.error("Admin booking post-create side effects failed:", err);
  }

  return Response.json(
    { ok: true, bookingIds: created.map((b) => b.id), emailSent, invoiceUrl, invoiceError, document },
    { status: 201 },
  );
}

type AdminBookingListRow = {
  id: string;
  client_name: string;
  client_email: string | null;
  start_time: string;
  end_time: string;
  status: string;
  source: string;
  series_id: string | null;
  typeName: string;
  payment: PaymentStatus;
  canceled_by: string | null;
  refund_status: string | null;
  refund_amount_cents: number | null;
};

type CoverageInvoice = { booking_id: string | null; status: string; hosted_invoice_url: string | null };

export async function GET(request: Request) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  const params = new URL(request.url).searchParams;
  const status = params.get("status");
  const q = sanitizeSearchQuery(params.get("q") ?? "");
  const rawTypeId = params.get("typeId");
  const typeId = rawTypeId && isUuid(rawTypeId) ? rawTypeId : null;
  const source = params.get("source");
  const page = Math.max(1, Math.floor(Number(params.get("page"))) || 1);
  const nowIso = new Date().toISOString();

  // Pending rows only while their checkout hold is live; an expired hold
  // is effectively released even if nothing has swept it yet.
  const liveHold = `status.eq.confirmed,pending_expires_at.gt."${nowIso}"`;

  const supabase = getSupabaseClient();
  let query = supabase
    .from("bookings")
    .select(
      `id, client_name, client_email, start_time, end_time, status, source, series_id, amount_paid_cents, payment_method, canceled_by, refund_status, refund_amount_cents, appointment_types(name), ${INVOICE_COVERAGE_SELECT}`,
    );

  if (status === "canceled") {
    query = query
      .eq("status", "canceled")
      .order("canceled_at", { ascending: false, nullsFirst: false })
      .order("start_time", { ascending: false });
  } else if (status === "past") {
    query = query
      .in("status", ["confirmed", "pending"])
      .or(liveHold)
      .lt("end_time", nowIso)
      .order("start_time", { ascending: false });
  } else {
    query = query
      .in("status", ["confirmed", "pending"])
      .or(liveHold)
      .gte("end_time", nowIso)
      .order("start_time", { ascending: true });
  }
  if (q) query = query.or(`client_name.ilike.%${q}%,client_email.ilike.%${q}%`);
  if (typeId) query = query.eq("appointment_type_id", typeId);
  if (source === "client" || source === "admin") query = query.eq("source", source);

  const from = (page - 1) * PAGE_SIZE;
  const { data, error } = await query.range(from, from + PAGE_SIZE);
  if (error) {
    console.error("admin bookings list failed:", error);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }

  const hasMore = data.length > PAGE_SIZE;
  const bookings: AdminBookingListRow[] = data.slice(0, PAGE_SIZE).map((b) => {
    const typeName = oneRel(b.appointment_types as { name: string } | { name: string }[] | null)?.name ?? "";
    return {
      id: b.id,
      client_name: b.client_name,
      client_email: b.client_email,
      start_time: b.start_time,
      end_time: b.end_time,
      status: b.status,
      source: b.source,
      series_id: b.series_id,
      typeName,
      canceled_by: b.canceled_by,
      refund_status: b.refund_status,
      refund_amount_cents: b.refund_amount_cents,
      payment: paymentStatus(
        b,
        coveringInvoice(
          b,
          b.invoice as unknown as CoverageInvoice | null,
          b.linked_invoices as unknown as CoverageInvoice[] | null,
        ),
      ),
    };
  });

  return Response.json({ bookings, hasMore });
}
