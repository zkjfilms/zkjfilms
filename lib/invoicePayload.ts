import type { SupabaseClient } from "@supabase/supabase-js";
import { MAX_LINE_BOOKINGS } from "@/lib/invoices";
import { EMAIL_REGEX, addMinutesToTime, businessLocalToUtcIso } from "@/lib/scheduling";
import { formatDateOnly, formatTimeRange } from "@/lib/format";
import type { InvoiceProvider, LineBookingInput, SourceLine } from "@/lib/directInvoices";

export type LineItemPayload = SourceLine;

// Optional per-line-item service date ("YYYY-MM-DD") for multi-day jobs. In
// POST it's folded into the description ("Oct 3, 2026 — Headshots", or the
// full time range for a booked line) rather than stored separately, so it
// reads the same on the Stripe hosted invoice/PDF, in the local
// invoice_line_items row, and in the admin list — no schema change. A dated
// line can also carry a booking ({ appointmentTypeId, startTime }), created
// on payment by the stripe-invoices webhook.
function parseLineItem(item: unknown): LineItemPayload | null {
  if (typeof item !== "object" || item === null) return null;
  const v = item as Record<string, unknown>;
  if (
    typeof v.description !== "string" ||
    !v.description.trim() ||
    typeof v.amountCents !== "number" ||
    !Number.isInteger(v.amountCents) ||
    v.amountCents <= 0 ||
    (v.date !== null && v.date !== undefined && (typeof v.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v.date)))
  ) {
    return null;
  }
  let booking: LineBookingInput | null = null;
  if (v.booking !== null && v.booking !== undefined) {
    const raw = v.booking as Record<string, unknown>;
    if (
      typeof v.date !== "string" ||
      typeof raw !== "object" ||
      typeof raw.appointmentTypeId !== "string" ||
      !raw.appointmentTypeId.trim() ||
      typeof raw.startTime !== "string" ||
      !/^\d{2}:\d{2}$/.test(raw.startTime)
    ) {
      return null;
    }
    booking = { appointmentTypeId: raw.appointmentTypeId, date: v.date, startTime: raw.startTime };
  }
  return {
    description: v.description.trim(),
    date: typeof v.date === "string" ? v.date : null,
    amountCents: v.amountCents,
    booking,
  };
}

type BillingAddressPayload = { line1: string; city: string; state: string; postalCode: string } | null;

export type CreatePayload = {
  clientName: string;
  clientEmail: string;
  bookingId: string | null;
  lineItems: LineItemPayload[];
  dueDate: string | null;
  clientPhone: string | null;
  billingAddress: BillingAddressPayload;
  bookingNotes: string | null;
  location: string | null;
  provider: InvoiceProvider;
  direct: unknown;
};

function parseBillingAddress(value: unknown): { value: BillingAddressPayload; valid: boolean } {
  if (value === null || value === undefined) return { value: null, valid: true };
  if (typeof value !== "object") return { value: null, valid: false };
  const v = value as Record<string, unknown>;
  const fields = ["line1", "city", "state", "postalCode"] as const;
  const parsed: Record<string, string> = {};
  for (const field of fields) {
    const raw = v[field];
    if (raw === undefined) {
      parsed[field] = "";
      continue;
    }
    if (typeof raw !== "string" || raw.trim().length > 100) return { value: null, valid: false };
    parsed[field] = raw.trim();
  }
  const isBlank = fields.every((field) => !parsed[field]);
  if (isBlank) return { value: null, valid: true };
  return {
    value: { line1: parsed.line1, city: parsed.city, state: parsed.state, postalCode: parsed.postalCode },
    valid: true,
  };
}

export function parseCreatePayload(body: unknown): CreatePayload | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;

  const { value: billingAddress, valid: billingAddressValid } = parseBillingAddress(b.billingAddress);
  const lineItems = Array.isArray(b.lineItems) ? b.lineItems.map(parseLineItem) : [];

  if (
    typeof b.clientName !== "string" ||
    !b.clientName.trim() ||
    typeof b.clientEmail !== "string" ||
    !EMAIL_REGEX.test(b.clientEmail.trim()) ||
    (b.bookingId !== null && typeof b.bookingId !== "string") ||
    lineItems.length === 0 ||
    !lineItems.every((item): item is LineItemPayload => item !== null) ||
    (b.dueDate !== null && (typeof b.dueDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(b.dueDate))) ||
    (b.clientPhone !== null &&
      b.clientPhone !== undefined &&
      (typeof b.clientPhone !== "string" || b.clientPhone.trim().length > 32)) ||
    (b.bookingNotes !== null &&
      b.bookingNotes !== undefined &&
      // Rides along in Stripe invoice metadata (lineBookingNotes in
      // lib/invoices.ts), which caps each value at 500 chars — this leaves
      // headroom under that limit rather than sitting flush against it.
      (typeof b.bookingNotes !== "string" || b.bookingNotes.trim().length > 450)) ||
    (b.location !== null &&
      b.location !== undefined &&
      // Shown as a Stripe invoice custom field, whose values cap at 140 chars.
      (typeof b.location !== "string" || b.location.trim().length > 140)) ||
    !billingAddressValid
  ) {
    return null;
  }
  return {
    clientName: b.clientName.trim(),
    clientEmail: b.clientEmail.trim(),
    bookingId: b.bookingId as string | null,
    lineItems: lineItems as LineItemPayload[],
    dueDate: b.dueDate as string | null,
    clientPhone: typeof b.clientPhone === "string" && b.clientPhone.trim() ? b.clientPhone.trim() : null,
    billingAddress,
    bookingNotes: typeof b.bookingNotes === "string" && b.bookingNotes.trim() ? b.bookingNotes.trim() : null,
    location: typeof b.location === "string" && b.location.trim() ? b.location.trim() : null,
    provider: b.provider === "direct" ? "direct" : "stripe",
    direct: b.direct ?? null,
  };
}

export async function prepareLineItems(
  supabase: SupabaseClient,
  payload: CreatePayload,
): Promise<
  | { ok: true; lineItems: { description: string; amountCents: number }[]; lineBookings: LineBookingInput[] }
  | { ok: false; status: number; error: string }
> {
  // Checked before anything is created in Stripe: the webhook can't ask the
  // admin to fix a bad line booking after the client has already paid.
  const lineBookings = payload.lineItems.flatMap((item) => (item.booking ? [item.booking] : []));
  if (lineBookings.length > MAX_LINE_BOOKINGS) {
    return { ok: false, status: 400, error: `An invoice can book at most ${MAX_LINE_BOOKINGS} line items.` };
  }
  const durations = new Map<string, number>();
  if (lineBookings.length > 0) {
    const typeIds = [...new Set(lineBookings.map((b) => b.appointmentTypeId))];
    const { data: types, error: typesError } = await supabase
      .from("appointment_types")
      .select("id, duration_minutes")
      .in("id", typeIds);
    if (typesError) {
      console.error("appointment_types lookup failed:", typesError);
      return { ok: false, status: 500, error: "Something went wrong." };
    }
    for (const b of lineBookings) {
      const type = types?.find((t) => t.id === b.appointmentTypeId);
      if (!type) {
        return { ok: false, status: 400, error: "A booked line item has an unknown appointment type." };
      }
      // addMinutesToTime doesn't wrap past midnight.
      if (Number(addMinutesToTime(b.startTime, type.duration_minutes).split(":")[0]) >= 24) {
        return { ok: false, status: 400, error: "A booked line item would run past midnight." };
      }
      durations.set(type.id, type.duration_minutes);
    }
  }

  // Booked lines show their full session time range ("Sat, Oct 3 ·
  // 10:00 AM–2:00 PM CDT — Headshots"), the same string the old
  // "Session date & time" field used to carry; dated-only lines show the date.
  const lineItems = payload.lineItems.map((item) => {
    let label: string | null = null;
    if (item.booking) {
      const { date, startTime, appointmentTypeId } = item.booking;
      const endTime = addMinutesToTime(startTime, durations.get(appointmentTypeId)!);
      label = formatTimeRange(businessLocalToUtcIso(date, startTime), businessLocalToUtcIso(date, endTime));
    } else if (item.date) {
      label = formatDateOnly(item.date);
    }
    return { description: label ? `${label} — ${item.description}` : item.description, amountCents: item.amountCents };
  });
  return { ok: true, lineItems, lineBookings };
}
