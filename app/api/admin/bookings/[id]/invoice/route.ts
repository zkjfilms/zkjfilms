import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { coveringInvoice, INVOICE_COVERAGE_SELECT, isRealDate } from "@/lib/adminBooking";
import { invoiceAdminBookings } from "@/lib/adminBookingInvoice";
import { oneRel } from "@/lib/relations";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

type CoverageInvoice = { booking_id: string | null; status: string };

// Whether an open or paid invoice already bills exactly this booking.
function isCovered(b: { id: string; invoice?: unknown; linked_invoices?: unknown }): boolean {
  return (
    coveringInvoice(
      b,
      b.invoice as CoverageInvoice | CoverageInvoice[] | null,
      b.linked_invoices as CoverageInvoice[] | null,
    ) !== null
  );
}

function typeNameOf(rel: unknown): string {
  return oneRel(rel as { name: string } | { name: string }[] | null)?.name ?? "Session";
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { id } = await params;

  const raw = await request.json().catch(() => null);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
  const body = raw as Record<string, unknown>;
  const { amountCents, dueDate, includeSeries, provider } = body;
  if (typeof amountCents !== "number" || !Number.isInteger(amountCents) || amountCents <= 0) {
    return Response.json({ error: "Invalid invoice amount." }, { status: 400 });
  }
  if (
    dueDate !== undefined &&
    dueDate !== null &&
    (typeof dueDate !== "string" || !DATE_RE.test(dueDate) || !isRealDate(dueDate))
  ) {
    return Response.json({ error: "Invalid invoice due date." }, { status: 400 });
  }
  if (includeSeries !== undefined && typeof includeSeries !== "boolean") {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  if (provider !== undefined && provider !== "stripe" && provider !== "direct") {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  const supabase = getSupabaseClient();
  const { data: booking, error } = await supabase
    .from("bookings")
    .select(`*, appointment_types(name, duration_minutes), ${INVOICE_COVERAGE_SELECT}`)
    .eq("id", id)
    .maybeSingle();
  if (error || !booking) {
    return Response.json({ error: "Booking not found." }, { status: 404 });
  }
  if (booking.status !== "confirmed") {
    return Response.json({ error: "Only confirmed bookings can be invoiced." }, { status: 409 });
  }
  if (!booking.client_email) {
    return Response.json({ error: "Add the client's email to send an invoice." }, { status: 409 });
  }
  if (booking.amount_paid_cents) {
    return Response.json({ error: "This booking is already paid." }, { status: 409 });
  }
  if (isCovered(booking)) {
    return Response.json({ error: "This booking already has an invoice." }, { status: 409 });
  }

  const targets = [booking];
  if (includeSeries === true && booking.series_id) {
    const { data: others, error: seriesError } = await supabase
      .from("bookings")
      .select(`*, appointment_types(name, duration_minutes), ${INVOICE_COVERAGE_SELECT}`)
      .eq("series_id", booking.series_id)
      .eq("status", "confirmed")
      .gte("start_time", new Date().toISOString())
      .neq("id", id);
    if (seriesError) {
      console.error("admin invoice series lookup failed:", seriesError);
      return Response.json({ error: "Something went wrong." }, { status: 500 });
    }
    // Skip sessions already paid or already billed on their own invoice.
    targets.push(...(others ?? []).filter((b) => !b.amount_paid_cents && !isCovered(b)));
    targets.sort((a, b) => a.start_time.localeCompare(b.start_time));
  }

  const result = await invoiceAdminBookings({
    bookings: targets.map((b) => ({
      id: b.id,
      start_time: b.start_time,
      end_time: b.end_time,
      typeName: typeNameOf(b.appointment_types),
    })),
    clientName: booking.client_name,
    clientEmail: booking.client_email,
    clientPhone: booking.client_phone ?? null,
    amountCentsEach: amountCents,
    dueDate: (dueDate as string | null | undefined) ?? null,
    provider: provider === "direct" ? "direct" : "stripe",
  });
  if (!result.ok) {
    return Response.json({ error: result.error }, { status: 502 });
  }
  return Response.json({ ok: true, invoiceUrl: result.hostedInvoiceUrl });
}
