import { EMAIL_REGEX } from "./scheduling";
import { capitalizeName } from "./names";
import { RECORD_METHODS, type InvoiceProvider, type RecordMethod } from "./directInvoices";

// Same set as direct-invoice payments, so a booking marked paid by a direct
// invoice (lib/invoiceBookings.ts recordBookingsPaid) is a valid method here.
export type PaymentMethod = RecordMethod;
export type PaymentInput =
  | { kind: "free" }
  | { kind: "paid"; amountCents: number; method: PaymentMethod }
  | { kind: "invoice"; amountCents: number; dueDate: string | null; provider: InvoiceProvider };
export type RepeatInput = {
  every: "weekly" | "every_2_weeks" | "monthly";
  count: number;
};
export type AdminBookingPayload = {
  appointmentTypeId: string;
  date: string;
  startTime: string;
  endTime: string;
  clientName: string;
  // Optional for admin bookings — null means "no email on file".
  clientEmail: string | null;
  clientPhone: string | null;
  notes: string | null;
  internalNotes: string | null;
  payment: PaymentInput;
  repeat: RepeatInput | null;
  sendEmail: boolean;
  // Email the signing link for the type's document (model release).
  sendDocument: boolean;
  // The owner left "Send model release" on (even with no client email).
  sendDocumentRequested: boolean;
  // Couples types: the partner gets their own copy (email optional).
  partnerName: string | null;
  partnerEmail: string | null;
  force: boolean;
};
export type AdminBookingUpdate = {
  clientName?: string;
  clientEmail?: string | null;
  clientPhone?: string | null;
  notes?: string | null;
  internalNotes?: string | null;
  appointmentTypeId?: string;
  time?: { date: string; startTime: string; endTime: string };
  payment?: { amountCents: number; method: PaymentMethod } | null;
  sendEmail: boolean;
  force: boolean;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;
const METHODS: readonly string[] = RECORD_METHODS;
const EVERY = ["weekly", "every_2_weeks", "monthly"];

type Rec = Record<string, unknown>;
type Err = { error: string };

function isRec(v: unknown): v is Rec {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function isErr(v: unknown): v is Err {
  return isRec(v) && typeof v.error === "string" && Object.keys(v).length === 1;
}
function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}
function optStr(v: unknown): string | null {
  return str(v) || null;
}
function posInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v > 0;
}

function parseTime(v: unknown): { date: string; startTime: string; endTime: string } | Err {
  if (!isRec(v)) return { error: "Time is required." };
  const date = str(v.date);
  const startTime = str(v.startTime);
  const endTime = str(v.endTime);
  if (!DATE_RE.test(date)) return { error: "Invalid date." };
  if (!TIME_RE.test(startTime) || !TIME_RE.test(endTime))
    return { error: "Invalid time." };
  if (endTime <= startTime) return { error: "End time must be after start time." };
  return { date, startTime, endTime };
}

function parsePayment(v: unknown): PaymentInput | Err {
  if (v === undefined || v === null) return { kind: "free" };
  if (!isRec(v)) return { error: "Invalid payment." };
  if (v.kind === "free") return { kind: "free" };
  if (v.kind === "paid") {
    if (!posInt(v.amountCents)) return { error: "Invalid payment amount." };
    if (typeof v.method !== "string" || !METHODS.includes(v.method))
      return { error: "Invalid payment method." };
    return { kind: "paid", amountCents: v.amountCents, method: v.method as PaymentMethod };
  }
  if (v.kind === "invoice") {
    if (!posInt(v.amountCents)) return { error: "Invalid invoice amount." };
    let dueDate: string | null = null;
    if (v.dueDate !== undefined && v.dueDate !== null && v.dueDate !== "") {
      if (typeof v.dueDate !== "string" || !DATE_RE.test(v.dueDate))
        return { error: "Invalid invoice due date." };
      dueDate = v.dueDate;
    }
    return { kind: "invoice", amountCents: v.amountCents, dueDate, provider: v.provider === "direct" ? "direct" : "stripe" };
  }
  return { error: "Invalid payment." };
}

function parseRepeat(v: unknown): RepeatInput | null | Err {
  if (v === undefined || v === null) return null;
  if (!isRec(v)) return { error: "Invalid repeat." };
  if (typeof v.every !== "string" || !EVERY.includes(v.every))
    return { error: "Invalid repeat frequency." };
  if (
    typeof v.count !== "number" ||
    !Number.isInteger(v.count) ||
    v.count < 2 ||
    v.count > 12
  )
    return { error: "Repeat count must be between 2 and 12." };
  return { every: v.every as RepeatInput["every"], count: v.count };
}

export function parseAdminBookingPayload(
  body: unknown,
): AdminBookingPayload | Err {
  if (!isRec(body)) return { error: "Invalid request." };
  const appointmentTypeId = str(body.appointmentTypeId);
  if (!appointmentTypeId) return { error: "Appointment type is required." };
  const clientName = capitalizeName(str(body.clientName) ?? "");
  if (!clientName) return { error: "Client name is required." };
  const clientEmail = optStr(body.clientEmail);
  if (clientEmail !== null && !EMAIL_REGEX.test(clientEmail))
    return { error: "Invalid client email." };
  const time = parseTime(body);
  if (isErr(time)) return time;
  const payment = parsePayment(body.payment);
  if (isErr(payment)) return payment;
  if (payment.kind === "invoice" && clientEmail === null)
    return { error: "Add the client's email to send an invoice." };
  const repeat = parseRepeat(body.repeat);
  if (repeat !== null && isErr(repeat)) return repeat;
  const partnerName = optStr(body.partnerName) ? capitalizeName(optStr(body.partnerName) ?? "") : null;
  const partnerEmail = partnerName ? optStr(body.partnerEmail) : null;
  if (partnerEmail !== null && !EMAIL_REGEX.test(partnerEmail)) return { error: "Invalid partner email." };
  return {
    appointmentTypeId,
    ...time,
    clientName,
    clientEmail,
    clientPhone: optStr(body.clientPhone),
    notes: optStr(body.notes),
    internalNotes: optStr(body.internalNotes),
    payment,
    repeat,
    // Nothing to send to without an email.
    sendEmail: body.sendEmail === true && clientEmail !== null,
    sendDocument: body.sendDocument !== false && clientEmail !== null,
    sendDocumentRequested: body.sendDocument !== false,
    partnerName,
    partnerEmail,
    force: body.force === true,
  };
}

export function parseAdminBookingUpdate(
  body: unknown,
): AdminBookingUpdate | Err {
  if (!isRec(body)) return { error: "Invalid request." };
  const out: AdminBookingUpdate = {
    sendEmail: body.sendEmail === true,
    force: body.force === true,
  };
  if ("clientName" in body) {
    const n = capitalizeName(str(body.clientName) ?? "");
    if (!n) return { error: "Client name is required." };
    out.clientName = n;
  }
  if ("clientEmail" in body) {
    const e = optStr(body.clientEmail);
    if (e !== null && !EMAIL_REGEX.test(e)) return { error: "Invalid client email." };
    out.clientEmail = e;
  }
  if ("clientPhone" in body) out.clientPhone = optStr(body.clientPhone);
  if ("notes" in body) out.notes = optStr(body.notes);
  if ("internalNotes" in body) out.internalNotes = optStr(body.internalNotes);
  if ("appointmentTypeId" in body) {
    const id = str(body.appointmentTypeId);
    if (!id) return { error: "Appointment type is required." };
    out.appointmentTypeId = id;
  }
  if ("time" in body) {
    const t = parseTime(body.time);
    if (isErr(t)) return t;
    out.time = t;
  }
  if ("payment" in body) {
    if (body.payment === null) {
      out.payment = null;
    } else {
      const p = body.payment;
      if (!isRec(p) || !posInt(p.amountCents))
        return { error: "Invalid payment amount." };
      if (typeof p.method !== "string" || !METHODS.includes(p.method))
        return { error: "Invalid payment method." };
      out.payment = { amountCents: p.amountCents, method: p.method as PaymentMethod };
    }
  }
  return out;
}

export function seriesDates(date: string, repeat: RepeatInput | null): string[] {
  if (!repeat) return [date];
  const [y, m, d] = date.split("-").map(Number);
  const fmt = (dt: Date) => dt.toISOString().slice(0, 10);
  const dates: string[] = [];
  if (repeat.every === "monthly") {
    for (let i = 0; i < 48 && dates.length < repeat.count; i++) {
      const dt = new Date(Date.UTC(y, m - 1 + i, d));
      if (dt.getUTCDate() === d) dates.push(fmt(dt));
    }
    return dates;
  }
  const step = repeat.every === "weekly" ? 7 : 14;
  for (let i = 0; i < repeat.count; i++) {
    dates.push(fmt(new Date(Date.UTC(y, m - 1, d + i * step))));
  }
  return dates;
}

export type PaymentStatus =
  | { kind: "paid"; amountCents: number | null; method: string | null; viaSeries?: boolean }
  | { kind: "invoiced"; url: string | null; viaSeries?: boolean }
  | { kind: "free" };

// PostgREST embeds that load the invoices covering a booking. Two foreign
// keys join bookings and invoices (bookings.invoice_id → the invoice that
// billed this exact booking; invoices.booking_id → the first booking an
// invoice was linked to), so every embed must name its FK or PostgREST
// rejects it as ambiguous.
export const INVOICE_COVERAGE_SELECT =
  "invoice:invoices!bookings_invoice_id_fkey(id, booking_id, status, hosted_invoice_url, stripe_invoice_id, payment_provider), " +
  "linked_invoices:invoices!invoices_booking_id_fkey(id, booking_id, status, hosted_invoice_url, stripe_invoice_id, payment_provider, created_at)";

export type CoverageCandidate = { status: string; booking_id: string | null };

// The open or paid invoice that covers a booking: the one recorded on the
// booking itself (bookings.invoice_id — set on every booking an admin
// invoice billed, including each session of a series), or, for invoices
// that predate that column or were linked from the general invoices page,
// one whose invoices.booking_id is this booking. Paid beats open. Coverage
// is never inferred from a sibling's start_time. `viaSeries` marks an
// invoice that is linked to a different (first) booking.
export function coveringInvoice<T extends CoverageCandidate>(
  booking: { id: string },
  own: T | T[] | null | undefined,
  linked: T[] | null | undefined,
): { invoice: T; viaSeries: boolean } | null {
  const ownList = Array.isArray(own) ? own : own ? [own] : [];
  const live = [...ownList, ...(linked ?? [])].filter(
    (i) => i.status === "open" || i.status === "paid",
  );
  const invoice = live.find((i) => i.status === "paid") ?? live[0];
  if (!invoice) return null;
  return { invoice, viaSeries: invoice.booking_id !== null && invoice.booking_id !== booking.id };
}

export function paymentStatus(
  b: { amount_paid_cents: number | null; payment_method: string | null },
  covering: { invoice: { status: string; hosted_invoice_url: string | null; payment_provider?: string | null }; viaSeries: boolean } | null,
): PaymentStatus {
  if (b.amount_paid_cents !== null && b.amount_paid_cents > 0) {
    return { kind: "paid", amountCents: b.amount_paid_cents, method: b.payment_method };
  }
  const series = covering?.viaSeries ? { viaSeries: true } : {};
  if (covering?.invoice.status === "paid") {
    return { kind: "paid", amountCents: null, method: covering.invoice.payment_provider === "direct" ? null : "stripe", ...series };
  }
  if (covering?.invoice.status === "open") {
    return { kind: "invoiced", url: covering.invoice.hosted_invoice_url, ...series };
  }
  return { kind: "free" };
}

// Cancel note when a canceled booking's invoice still bills other
// confirmed sessions and so was left open.
export const SHARED_INVOICE_KEPT_OPEN =
  "Invoice still open for the other sessions — adjust it if needed.";

// Cancel note when the canceled booking's direct invoice already has
// payments recorded: it's left open for the owner to settle (refund or keep).
export const DIRECT_INVOICE_HAS_PAYMENTS =
  "Invoice has payments recorded, so it was left open — refund the client directly if needed, then void it.";

// Spreads an invoice's paid total across exactly the bookings it billed,
// ordered by start_time, with any remainder on the first.
export function allocateInvoicePayment(
  bookings: { id: string; start_time: string }[],
  totalCents: number,
): { id: string; amountCents: number }[] {
  const ordered = [...bookings].sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time));
  const amounts = splitAmountCents(totalCents, ordered.length);
  return ordered.map((b, i) => ({ id: b.id, amountCents: amounts[i] }));
}

// Splits an invoice's paid total across the bookings it covered so the
// per-booking amount_paid_cents still sums to what the client paid. Any
// remainder cent(s) go on the first booking.
export function splitAmountCents(totalCents: number, count: number): number[] {
  if (count <= 0) return [];
  const each = Math.floor(totalCents / count);
  const out = Array.from({ length: count }, () => each);
  out[0] += totalCents - each * count;
  return out;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(v: string): boolean {
  return UUID_RE.test(v);
}

// Strips characters that would break or alter a PostgREST `.or()` filter
// built from free-text search input.
export function sanitizeSearchQuery(q: string): string {
  return q.replace(/[,()%*"\\:]/g, "").trim();
}

export function timeToMinutes(t: string): number {
  const [h, m] = t.split(":");
  return Number(h) * 60 + Number(m);
}

export function isRealDate(date: string): boolean {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isRealTime(t: string): boolean {
  const [h, m] = t.split(":").map(Number);
  return h <= 23 && m <= 59;
}

// A Stripe payment with no Checkout payment intent came through an
// invoice — those are refunded from the Stripe dashboard, not here.
export function isPaidViaInvoice(b: {
  payment_method: string | null;
  payment_intent_id: string | null;
  amount_paid_cents: number | null;
}): boolean {
  return b.payment_method === "stripe" && !b.payment_intent_id && b.amount_paid_cents !== null;
}
