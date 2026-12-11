// Pure logic for direct (no-Stripe) invoices — safe to import from client
// components. Anything touching Supabase, email or crypto lives in
// lib/directInvoiceStore.ts.
import { formatCents } from "@/lib/format";
import { SITE_URL } from "@/lib/seo";
import { utcIsoToBusinessDate } from "@/lib/scheduling";

export const DIRECT_METHODS = ["zelle", "venmo", "check", "bank_transfer"] as const;
export type DirectMethod = (typeof DIRECT_METHODS)[number];
export const RECORD_METHODS = ["zelle", "venmo", "check", "bank_transfer", "cash", "other"] as const;
export type RecordMethod = (typeof RECORD_METHODS)[number];
export const METHOD_LABELS: Record<RecordMethod, string> = {
  zelle: "Zelle",
  venmo: "Venmo",
  check: "Check",
  bank_transfer: "Bank transfer",
  cash: "Cash",
  other: "Other",
};
export type InvoiceProvider = "stripe" | "direct";

export const REMINDER_KINDS = ["before_due", "overdue_1", "overdue_7"] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];

export const MAX_OPEN_REPORTS = 3;
export const VENMO_WARNING_CENTS = 50_000;
export const DEFAULT_DUE_DAYS = 30;

export type LineBookingInput = { appointmentTypeId: string; date: string; startTime: string };
// One line as the admin typed it (before the date/time label is folded
// into the description) — stored so edit and duplicate can re-fill the form.
export type SourceLine = {
  description: string;
  date: string | null;
  amountCents: number;
  booking: LineBookingInput | null;
};
export type PendingBooking = {
  appointmentTypeId: string;
  date: string;
  startTime: string;
  clientPhone: string;
  notes: string;
  location: string;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const posInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;

export function sumCents(rows: { amount_cents: number }[] | null | undefined): number {
  return (rows ?? []).reduce((sum, r) => sum + r.amount_cents, 0);
}

export type DirectSummary = {
  status: "void" | "paid" | "partial" | "open";
  paidCents: number;
  balanceCents: number;
  overdue: boolean;
};

export function summarizeDirectInvoice(p: {
  status: string;
  totalCents: number;
  paidCents: number;
  dueDate: string | null;
  today: string;
}): DirectSummary {
  const balanceCents = Math.max(0, p.totalCents - p.paidCents);
  if (p.status === "void") return { status: "void", paidCents: p.paidCents, balanceCents, overdue: false };
  if (p.status === "paid" || (p.totalCents > 0 && balanceCents === 0)) {
    return { status: "paid", paidCents: p.paidCents, balanceCents: 0, overdue: false };
  }
  return {
    status: p.paidCents > 0 ? "partial" : "open",
    paidCents: p.paidCents,
    balanceCents,
    overdue: p.dueDate !== null && p.dueDate < p.today,
  };
}

export function bookingThresholdReached(paidCents: number, depositCents: number | null): boolean {
  if (paidCents <= 0) return false;
  return depositCents === null ? true : paidCents >= depositCents;
}

export function shouldBookLines(p: {
  paidCents: number;
  depositCents: number | null;
  lineBookingsBookedAt: string | null;
  lineBookingCount: number;
}): boolean {
  return p.lineBookingCount > 0 && p.lineBookingsBookedAt === null && bookingThresholdReached(p.paidCents, p.depositCents);
}

export function addDaysToDate(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export type RecordPaymentInput = {
  amountCents: number;
  method: RecordMethod;
  receivedOn: string;
  note: string | null;
  sendReceipt: boolean;
};

export function parseRecordPayment(body: unknown, balanceCents: number, today: string): RecordPaymentInput | { error: string } {
  if (!isRec(body)) return { error: "Invalid payment." };
  if (!posInt(body.amountCents)) return { error: "Enter a payment amount." };
  if (body.amountCents > balanceCents) return { error: `That's more than the ${formatCents(balanceCents)} still due.` };
  if (typeof body.method !== "string" || !(RECORD_METHODS as readonly string[]).includes(body.method)) {
    return { error: "Choose how it was paid." };
  }
  if (typeof body.receivedOn !== "string" || !DATE_RE.test(body.receivedOn)) return { error: "Enter the date it arrived." };
  if (body.receivedOn > today) return { error: "The received date can't be in the future." };
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (note.length > 300) return { error: "Keep the note under 300 characters." };
  return {
    amountCents: body.amountCents,
    method: body.method as RecordMethod,
    receivedOn: body.receivedOn,
    note: note || null,
    sendReceipt: body.sendReceipt !== false,
  };
}

function parseMethods(raw: unknown, configured: DirectMethod[]): DirectMethod[] | { error: string } {
  if (!Array.isArray(raw)) return { error: "Choose at least one payment method." };
  const out: DirectMethod[] = [];
  for (const m of raw) {
    if (typeof m !== "string" || !(DIRECT_METHODS as readonly string[]).includes(m)) return { error: "Invalid payment method." };
    if (!configured.includes(m as DirectMethod)) {
      return { error: `Set up ${METHOD_LABELS[m as DirectMethod]} in Payment details first.` };
    }
    if (!out.includes(m as DirectMethod)) out.push(m as DirectMethod);
  }
  if (out.length === 0) return { error: "Choose at least one payment method." };
  return out;
}

export type DirectOptions = { methods: DirectMethod[]; depositCents: number | null; autoReminders: boolean };

export function parseDirectOptions(raw: unknown, totalCents: number, configured: DirectMethod[]): DirectOptions | { error: string } {
  if (!isRec(raw)) return { error: "Choose at least one payment method." };
  const methods = parseMethods(raw.methods, configured);
  if ("error" in methods) return methods;
  let depositCents: number | null = null;
  if (raw.depositCents !== undefined && raw.depositCents !== null) {
    if (!posInt(raw.depositCents)) return { error: "Enter a valid deposit." };
    if (raw.depositCents > totalCents) return { error: "The deposit can't be more than the total." };
    depositCents = raw.depositCents;
  }
  return { methods, depositCents, autoReminders: raw.autoReminders !== false };
}

export type DirectEditMode = "full" | "limited";

export function directEditMode(p: { paymentCount: number; lineBookingsBookedAt: string | null }): DirectEditMode {
  return p.paymentCount === 0 && p.lineBookingsBookedAt === null ? "full" : "limited";
}

export type LimitedEdit = { dueDate?: string; methods?: DirectMethod[]; autoReminders?: boolean };

export function parseLimitedEdit(body: unknown, configured: DirectMethod[]): LimitedEdit | { error: string } {
  if (!isRec(body)) return { error: "Invalid change." };
  const out: LimitedEdit = {};
  if (body.dueDate !== undefined) {
    if (typeof body.dueDate !== "string" || !DATE_RE.test(body.dueDate)) return { error: "Invalid due date." };
    out.dueDate = body.dueDate;
  }
  if (body.methods !== undefined) {
    const methods = parseMethods(body.methods, configured);
    if ("error" in methods) return methods;
    out.methods = methods;
  }
  if (body.autoReminders !== undefined) {
    if (typeof body.autoReminders !== "boolean") return { error: "Invalid reminders setting." };
    out.autoReminders = body.autoReminders;
  }
  if (Object.keys(out).length === 0) return { error: "Nothing to change." };
  return out;
}

export function canVoidDirect(p: { status: string; paymentCount: number }): { ok: true } | { ok: false; error: string } {
  if (p.status !== "open") return { ok: false, error: "Only an open invoice can be voided." };
  if (p.paymentCount > 0) {
    return { ok: false, error: "This invoice has payments recorded — undo them first if you really want to void it." };
  }
  return { ok: true };
}

export type PaymentReportInput =
  | { kind: "report"; method: DirectMethod; amountCents: number | null; note: string | null }
  | { kind: "spam" };

export function parsePaymentReport(body: unknown, allowed: DirectMethod[]): PaymentReportInput | { error: string } {
  if (!isRec(body)) return { error: "Invalid request." };
  // Hidden form field real people never fill in.
  if (typeof body.website === "string" && body.website.trim()) return { kind: "spam" };
  if (typeof body.method !== "string" || !allowed.includes(body.method as DirectMethod)) {
    return { error: "Choose how you paid." };
  }
  let amountCents: number | null = null;
  if (body.amountCents !== undefined && body.amountCents !== null) {
    if (!posInt(body.amountCents)) return { error: "Enter a valid amount, or leave it blank." };
    amountCents = body.amountCents;
  }
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (note.length > 500) return { error: "Keep the note under 500 characters." };
  return { kind: "report", method: body.method as DirectMethod, amountCents, note: note || null };
}

// Only the latest applicable reminder is sent; once a later kind has gone
// out, earlier kinds never will.
export function pickReminder(p: {
  dueDate: string;
  today: string;
  createdOn: string;
  sent: ReminderKind[];
  paused: boolean;
}): ReminderKind | null {
  if (p.paused) return null;
  const sent = new Set(p.sent);
  if (sent.has("overdue_7")) return null;
  if (p.today >= addDaysToDate(p.dueDate, 7)) return "overdue_7";
  if (sent.has("overdue_1")) return null;
  if (p.today >= addDaysToDate(p.dueDate, 1)) return "overdue_1";
  if (sent.has("before_due")) return null;
  const beforeOn = addDaysToDate(p.dueDate, -3);
  if (p.today >= beforeOn && p.createdOn <= beforeOn) return "before_due";
  return null;
}

export type PaymentCsvRow = {
  receivedOn: string;
  invoiceNumber: string | null;
  clientName: string;
  method: RecordMethod;
  amountCents: number;
  note: string | null;
};

function csvCell(value: string): string {
  // A leading =, +, - or @ makes spreadsheets run the cell as a formula.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function paymentsCsv(rows: PaymentCsvRow[]): string {
  const lines = [["Date received", "Invoice", "Client", "Method", "Amount", "Note"].join(",")];
  for (const r of rows) {
    lines.push(
      [r.receivedOn, r.invoiceNumber ?? "", r.clientName, METHOD_LABELS[r.method], (r.amountCents / 100).toFixed(2), r.note ?? ""]
        .map(csvCell)
        .join(","),
    );
  }
  return lines.join("\r\n") + "\r\n";
}

export function invoicePageUrl(token: string): string {
  return `${SITE_URL}/invoice/${token}`;
}

export function pendingFromDirectInvoice(
  inv: { line_bookings: LineBookingInput[]; client_phone: string | null; booking_notes: string | null; location: string | null },
  fallbackLocation: string,
): PendingBooking[] {
  return inv.line_bookings.map((b) => ({
    appointmentTypeId: b.appointmentTypeId,
    date: b.date,
    startTime: b.startTime,
    clientPhone: inv.client_phone ?? "",
    notes: inv.booking_notes ?? "",
    location: inv.location ?? fallbackLocation,
  }));
}

export const REMINDER_LABELS: Record<ReminderKind, string> = {
  before_due: "Due-soon reminder",
  overdue_1: "Past-due reminder",
  overdue_7: "Final reminder",
};

export function directStatusLabel(s: DirectSummary): string {
  if (s.status === "void") return "Void";
  if (s.status === "paid") return "Paid";
  const due = `${formatCents(s.balanceCents)} due`;
  if (s.overdue) return `Overdue · ${due}`;
  if (s.status === "partial") return `Partial · ${due}`;
  return "Open";
}

// What the invoice form is seeded with for edit / duplicate.
export type InvoiceFormInitial = {
  provider: InvoiceProvider;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  bookingId: string | null;
  lines: SourceLine[];
  dueDate: string;
  location: string;
  notes: string;
  methods: DirectMethod[];
  depositCents: number | null;
  autoReminders: boolean;
};

// The invoice-row columns the form needs (Stripe rows have nulls for the
// direct-only columns).
export type InvoiceForForm = {
  payment_provider: InvoiceProvider | null;
  client_name: string;
  client_email: string;
  client_phone: string | null;
  booking_id: string | null;
  due_date: string | null;
  location: string | null;
  booking_notes: string | null;
  payment_methods: DirectMethod[] | null;
  deposit_cents: number | null;
  auto_reminders: boolean | null;
  source_lines: SourceLine[] | null;
  invoice_line_items: { description: string; amount_cents: number; sort_order?: number | null }[];
};

// Edit keeps everything. Duplicate keeps the client and line items but not
// dates, bookings, the linked booking or the deposit (spec Addition #7).
export function formInitialFromInvoice(
  inv: InvoiceForForm,
  mode: "edit" | "duplicate",
  configured: DirectMethod[],
): InvoiceFormInitial {
  const stored: SourceLine[] = inv.source_lines?.length
    ? inv.source_lines
    : [...inv.invoice_line_items]
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
        .map((i) => ({ description: i.description, date: null, amountCents: i.amount_cents, booking: null }));
  const duplicate = mode === "duplicate";
  const kept = (inv.payment_methods ?? []).filter((m) => configured.includes(m));
  return {
    provider: inv.payment_provider === "direct" ? "direct" : "stripe",
    clientName: inv.client_name,
    clientEmail: inv.client_email,
    clientPhone: inv.client_phone ?? "",
    bookingId: duplicate ? null : inv.booking_id,
    lines: duplicate ? stored.map((l) => ({ ...l, date: null, booking: null })) : stored,
    dueDate: duplicate ? "" : (inv.due_date ?? ""),
    location: duplicate ? "" : (inv.location ?? ""),
    notes: duplicate ? "" : (inv.booking_notes ?? ""),
    methods: kept.length ? kept : [...configured],
    depositCents: duplicate ? null : inv.deposit_cents,
    autoReminders: inv.auto_reminders ?? true,
  };
}

export function reminderForInvoice(p: {
  dueDate: string | null;
  createdAt: string; // ISO instant
  today: string;
  totalCents: number;
  paidCents: number;
  sent: ReminderKind[];
  openReports: number;
}): ReminderKind | null {
  if (!p.dueDate || p.totalCents - p.paidCents <= 0) return null;
  return pickReminder({
    dueDate: p.dueDate,
    today: p.today,
    createdOn: utcIsoToBusinessDate(p.createdAt),
    sent: p.sent,
    paused: p.openReports > 0,
  });
}

export function invoiceBalanceCents(inv: {
  invoice_line_items?: { amount_cents: number }[] | null;
  invoice_payments?: { amount_cents: number }[] | null;
}): number {
  return Math.max(0, sumCents(inv.invoice_line_items) - sumCents(inv.invoice_payments));
}

export function daysBetween(from: string, to: string): number {
  const utc = (d: string) => {
    const [y, m, day] = d.split("-").map(Number);
    return Date.UTC(y, m - 1, day);
  };
  return Math.round((utc(to) - utc(from)) / 86_400_000);
}

export type OverdueDirect = {
  id: string;
  clientName: string;
  invoiceNumber: string;
  balanceCents: number;
  daysOverdue: number;
};

export function overdueDirectInvoices(
  rows: {
    id: string;
    payment_provider: string | null;
    client_name: string;
    invoice_number: string | null;
    due_date: string | null;
    invoice_line_items?: { amount_cents: number }[] | null;
    invoice_payments?: { amount_cents: number }[] | null;
  }[],
  today: string,
): OverdueDirect[] {
  return rows
    .filter((r) => r.payment_provider === "direct" && r.due_date !== null && r.due_date < today)
    .map((r) => ({
      id: r.id,
      clientName: r.client_name,
      invoiceNumber: r.invoice_number ?? "",
      balanceCents: invoiceBalanceCents(r),
      daysOverdue: daysBetween(r.due_date!, today),
    }))
    .filter((r) => r.balanceCents > 0)
    .sort((a, b) => b.daysOverdue - a.daysOverdue);
}

export function parseExportRange(
  p: { from: string | null; to: string | null },
  today: string,
): { from: string; to: string } | { error: string } {
  const from = p.from || `${today.slice(0, 4)}-01-01`;
  const to = p.to || today;
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) return { error: "Invalid date range." };
  if (from > to) return { error: "The start date is after the end date." };
  return { from, to };
}
