import { EMAIL_REGEX } from "./scheduling";

export type PaymentMethod = "cash" | "venmo" | "check" | "other";
export type PaymentInput =
  | { kind: "free" }
  | { kind: "paid"; amountCents: number; method: PaymentMethod }
  | { kind: "invoice"; amountCents: number; dueDate: string | null };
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
  clientEmail: string;
  clientPhone: string | null;
  notes: string | null;
  internalNotes: string | null;
  payment: PaymentInput;
  repeat: RepeatInput | null;
  sendEmail: boolean;
  force: boolean;
};
export type AdminBookingUpdate = {
  clientName?: string;
  clientEmail?: string;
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
const METHODS = ["cash", "venmo", "check", "other"];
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
    return { kind: "invoice", amountCents: v.amountCents, dueDate };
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
  const clientName = str(body.clientName);
  if (!clientName) return { error: "Client name is required." };
  const clientEmail = str(body.clientEmail);
  if (!EMAIL_REGEX.test(clientEmail)) return { error: "Invalid client email." };
  const time = parseTime(body);
  if (isErr(time)) return time;
  const payment = parsePayment(body.payment);
  if (isErr(payment)) return payment;
  const repeat = parseRepeat(body.repeat);
  if (repeat !== null && isErr(repeat)) return repeat;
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
    sendEmail: body.sendEmail === true,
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
    const n = str(body.clientName);
    if (!n) return { error: "Client name is required." };
    out.clientName = n;
  }
  if ("clientEmail" in body) {
    const e = str(body.clientEmail);
    if (!EMAIL_REGEX.test(e)) return { error: "Invalid client email." };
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
  | { kind: "paid"; amountCents: number | null; method: string | null }
  | { kind: "invoiced"; url: string | null }
  | { kind: "free" };

export function paymentStatus(
  b: { amount_paid_cents: number | null; payment_method: string | null },
  invoices: { status: string; hosted_invoice_url: string | null }[],
): PaymentStatus {
  if (b.amount_paid_cents !== null && b.amount_paid_cents > 0) {
    return { kind: "paid", amountCents: b.amount_paid_cents, method: b.payment_method };
  }
  if (invoices.some((i) => i.status === "paid")) {
    return { kind: "paid", amountCents: null, method: "stripe" };
  }
  const open = invoices.find((i) => i.status === "open");
  if (open) return { kind: "invoiced", url: open.hosted_invoice_url };
  return { kind: "free" };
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
