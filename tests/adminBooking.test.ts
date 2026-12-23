import { describe, it, expect } from "vitest";
import {
  parseAdminBookingPayload,
  parseAdminBookingUpdate,
  seriesDates,
  paymentStatus,
  coveringInvoice,
  allocateInvoicePayment,
  splitAmountCents,
  isUuid,
  sanitizeSearchQuery,
  isPaidViaInvoice,
} from "@/lib/adminBooking";

const valid = {
  appointmentTypeId: "t1",
  date: "2026-12-06",
  startTime: "09:00",
  endTime: "10:00",
  clientName: "  Jane  ",
  clientEmail: " jane@example.com ",
  clientPhone: "",
  notes: "  ",
  internalNotes: "",
};
const bad = (over: Record<string, unknown>) =>
  "error" in parseAdminBookingPayload({ ...valid, ...over });

describe("parseAdminBookingPayload", () => {
  it("parses minimal body", () => {
    expect(parseAdminBookingPayload(valid)).toEqual({
      appointmentTypeId: "t1",
      date: "2026-12-06",
      startTime: "09:00",
      endTime: "10:00",
      clientName: "Jane",
      clientEmail: "jane@example.com",
      clientPhone: null,
      notes: null,
      internalNotes: null,
      payment: { kind: "free" },
      repeat: null,
      sendEmail: false,
      sendDocument: true,
      sendDocumentRequested: true,
      partnerName: null,
      partnerEmail: null,
      force: false,
    });
  });
  it("defaults sendDocument to true", () => {
    expect(parseAdminBookingPayload(valid)).toMatchObject({ sendDocument: true });
  });
  it("respects sendDocument: false", () => {
    expect(parseAdminBookingPayload({ ...valid, sendDocument: false })).toMatchObject({ sendDocument: false });
  });
  it("forces sendDocument false when there is no email", () => {
    expect(parseAdminBookingPayload({ ...valid, clientEmail: "", sendDocument: true })).toMatchObject({
      sendDocument: false,
    });
  });
  it("treats a blank email as no email and never sends to it", () => {
    for (const clientEmail of ["", "   ", undefined, null]) {
      const r = parseAdminBookingPayload({ ...valid, clientEmail, sendEmail: true });
      expect(r).toMatchObject({ clientEmail: null, sendEmail: false });
    }
    expect(parseAdminBookingPayload({ ...valid, sendEmail: true })).toMatchObject({
      clientEmail: "jane@example.com",
      sendEmail: true,
    });
  });
  it("allows free and paid without an email, but not an invoice", () => {
    expect(
      parseAdminBookingPayload({
        ...valid,
        clientEmail: "",
        payment: { kind: "paid", amountCents: 100, method: "cash" },
      }),
    ).toMatchObject({ clientEmail: null, payment: { kind: "paid" } });
    expect(
      parseAdminBookingPayload({
        ...valid,
        clientEmail: "",
        payment: { kind: "invoice", amountCents: 100, dueDate: null },
      }),
    ).toEqual({ error: "Add the client's email to send an invoice." });
  });
  it("rejects bad input", () => {
    expect(bad({ clientName: "" })).toBe(true);
    expect(bad({ clientEmail: "nope" })).toBe(true);
    expect(bad({ date: "2026-1-5" })).toBe(true);
    expect(bad({ startTime: "9:00" })).toBe(true);
    expect(bad({ endTime: "09:00" })).toBe(true);
    expect(bad({ endTime: "08:00" })).toBe(true);
    const paid = (o: Record<string, unknown>) => ({
      payment: { kind: "paid", amountCents: 100, method: "cash", ...o },
    });
    expect(bad(paid({ amountCents: 0 }))).toBe(true);
    expect(bad(paid({ amountCents: 1.5 }))).toBe(true);
    expect(bad(paid({ method: "bitcoin" }))).toBe(true);
    expect(bad({ payment: { kind: "invoice", amountCents: 0, dueDate: null } })).toBe(true);
    expect(bad({ payment: { kind: "invoice", amountCents: 100, dueDate: "12/1" } })).toBe(true);
    expect(bad({ repeat: { every: "weekly", count: 1 } })).toBe(true);
    expect(bad({ repeat: { every: "weekly", count: 13 } })).toBe(true);
    expect(bad({ repeat: { every: "daily", count: 3 } })).toBe(true);
  });
  it("accepts valid payment and repeat", () => {
    const r = parseAdminBookingPayload({
      ...valid,
      payment: { kind: "invoice", amountCents: 5000, dueDate: "2026-12-20" },
      repeat: { every: "weekly", count: 3 },
      sendEmail: true,
      force: true,
    });
    expect(r).toMatchObject({
      payment: { kind: "invoice", amountCents: 5000, dueDate: "2026-12-20" },
      repeat: { every: "weekly", count: 3 },
      sendEmail: true,
      force: true,
    });
  });
  it("reads the invoice provider, defaulting to Stripe", () => {
    const pay = (payment: Record<string, unknown>) =>
      parseAdminBookingPayload({ ...valid, payment: { kind: "invoice", amountCents: 5000, dueDate: null, ...payment } });
    expect(pay({ provider: "direct" })).toMatchObject({ payment: { kind: "invoice", provider: "direct" } });
    expect(pay({})).toMatchObject({ payment: { kind: "invoice", provider: "stripe" } });
    expect(pay({ provider: "paypal" })).toMatchObject({ payment: { kind: "invoice", provider: "stripe" } });
  });
  it("accepts Zelle and bank transfer as recorded methods", () => {
    for (const method of ["zelle", "bank_transfer"]) {
      expect(
        parseAdminBookingPayload({ ...valid, payment: { kind: "paid", amountCents: 100, method } }),
      ).toMatchObject({ payment: { kind: "paid", method } });
    }
  });
});

describe("parseAdminBookingUpdate", () => {
  it("accepts sendEmail alone", () => {
    expect(parseAdminBookingUpdate({ sendEmail: true })).toEqual({
      sendEmail: true,
      force: false,
    });
  });
  it("validates time", () => {
    expect(
      "error" in
        parseAdminBookingUpdate({
          time: { date: "2026-12-06", startTime: "10:00", endTime: "09:00" },
        }),
    ).toBe(true);
    expect(
      parseAdminBookingUpdate({
        time: { date: "2026-12-06", startTime: "09:00", endTime: "10:00" },
      }),
    ).toMatchObject({ time: { date: "2026-12-06", startTime: "09:00", endTime: "10:00" } });
  });
  it("allows payment null", () => {
    expect(parseAdminBookingUpdate({ payment: null })).toMatchObject({ payment: null });
  });
  it("validates fields", () => {
    expect("error" in parseAdminBookingUpdate({ clientEmail: "bad" })).toBe(true);
    expect(parseAdminBookingUpdate({ clientEmail: "" })).toMatchObject({ clientEmail: null });
    expect(parseAdminBookingUpdate({ clientEmail: " a@b.co " })).toMatchObject({ clientEmail: "a@b.co" });
    expect(parseAdminBookingUpdate({})).not.toHaveProperty("clientEmail");
    expect("error" in parseAdminBookingUpdate({ clientName: "" })).toBe(true);
    expect(parseAdminBookingUpdate({ clientPhone: "" })).toMatchObject({ clientPhone: null });
  });
});

describe("seriesDates", () => {
  it("handles no repeat", () => {
    expect(seriesDates("2026-12-06", null)).toEqual(["2026-12-06"]);
  });
  it("weekly and biweekly", () => {
    expect(seriesDates("2026-12-06", { every: "weekly", count: 3 })).toEqual([
      "2026-12-06",
      "2026-12-13",
      "2026-12-20",
    ]);
    expect(seriesDates("2026-12-06", { every: "every_2_weeks", count: 2 })).toEqual([
      "2026-12-06",
      "2026-12-20",
    ]);
  });
  it("monthly skips short months", () => {
    expect(seriesDates("2027-01-31", { every: "monthly", count: 4 })).toEqual([
      "2027-01-31",
      "2027-03-31",
      "2027-05-31",
      "2027-07-31",
    ]);
  });
  it("is DST safe", () => {
    expect(seriesDates("2027-03-07", { every: "weekly", count: 2 })).toEqual([
      "2027-03-07",
      "2027-03-14",
    ]);
  });
});

describe("paymentStatus", () => {
  const none = { amount_paid_cents: null, payment_method: null };
  const cov = (status: string, viaSeries = false) => ({
    invoice: { status, hosted_invoice_url: "u" },
    viaSeries,
  });
  it("covers cases", () => {
    expect(paymentStatus({ amount_paid_cents: 15000, payment_method: "cash" }, null)).toEqual({
      kind: "paid",
      amountCents: 15000,
      method: "cash",
    });
    expect(paymentStatus(none, cov("paid"))).toEqual({
      kind: "paid",
      amountCents: null,
      method: "stripe",
    });
    expect(paymentStatus(none, cov("open"))).toEqual({ kind: "invoiced", url: "u" });
    expect(paymentStatus(none, null)).toEqual({ kind: "free" });
  });
  it("does not call a paid direct invoice Stripe", () => {
    expect(
      paymentStatus(none, {
        invoice: { status: "paid", hosted_invoice_url: "u", payment_provider: "direct" },
        viaSeries: false,
      }),
    ).toEqual({ kind: "paid", amountCents: null, method: null });
  });
  it("marks a series invoice", () => {
    expect(paymentStatus(none, cov("open", true))).toEqual({
      kind: "invoiced",
      url: "u",
      viaSeries: true,
    });
    expect(paymentStatus(none, cov("paid", true))).toEqual({
      kind: "paid",
      amountCents: null,
      method: "stripe",
      viaSeries: true,
    });
  });
  it("prefers the booking's recorded payment", () => {
    expect(
      paymentStatus({ amount_paid_cents: 500, payment_method: "stripe" }, cov("paid", true)),
    ).toEqual({ kind: "paid", amountCents: 500, method: "stripe" });
  });
});

describe("coveringInvoice", () => {
  const b = { id: "b2" };
  const inv = (id: string, booking_id: string | null, status: string) => ({ id, booking_id, status });
  it("returns null with nothing live", () => {
    expect(coveringInvoice(b, null, [])).toBeNull();
    expect(coveringInvoice(b, undefined, undefined)).toBeNull();
    expect(coveringInvoice(b, inv("i1", "b2", "void"), [inv("i2", "b2", "uncollectible")])).toBeNull();
  });
  it("uses the invoice recorded on the booking (series invoice on a later session)", () => {
    const series = inv("i1", "b1", "open");
    expect(coveringInvoice(b, series, [])).toEqual({ invoice: series, viaSeries: true });
  });
  it("does not treat a sibling's invoice as coverage", () => {
    // A single-session invoice on b1 is not recorded on b2, so b2 is not
    // covered — coverage is never inferred from the series.
    expect(coveringInvoice(b, null, [])).toBeNull();
  });
  it("falls back to an invoice linked via invoices.booking_id", () => {
    const legacy = inv("i3", "b2", "open");
    expect(coveringInvoice(b, null, [legacy])).toEqual({ invoice: legacy, viaSeries: false });
  });
  it("accepts an array-shaped embed", () => {
    const own = inv("i1", "b2", "paid");
    expect(coveringInvoice(b, [own], null)).toEqual({ invoice: own, viaSeries: false });
  });
  it("prefers paid over open", () => {
    const open = inv("i1", "b1", "open");
    const paid = inv("i2", "b2", "paid");
    expect(coveringInvoice(b, open, [paid])?.invoice).toBe(paid);
  });
  it("does not flag series for an invoice with no linked booking", () => {
    expect(coveringInvoice(b, inv("i1", null, "open"), [])?.viaSeries).toBe(false);
  });
});

describe("allocateInvoicePayment", () => {
  it("splits across exactly the given bookings, remainder on the earliest", () => {
    expect(
      allocateInvoicePayment(
        [
          { id: "b3", start_time: "2026-12-20T17:00:00+00:00" },
          { id: "b1", start_time: "2026-12-06T17:00:00+00:00" },
          { id: "b2", start_time: "2026-12-13T17:00:00.000Z" },
        ],
        10000,
      ),
    ).toEqual([
      { id: "b1", amountCents: 3334 },
      { id: "b2", amountCents: 3333 },
      { id: "b3", amountCents: 3333 },
    ]);
  });
  it("handles one or none", () => {
    expect(allocateInvoicePayment([{ id: "b1", start_time: "2026-12-06T17:00:00Z" }], 500)).toEqual([
      { id: "b1", amountCents: 500 },
    ]);
    expect(allocateInvoicePayment([], 500)).toEqual([]);
  });
});

describe("splitAmountCents", () => {
  it("splits evenly", () => {
    expect(splitAmountCents(30000, 3)).toEqual([10000, 10000, 10000]);
  });
  it("puts the remainder on the first", () => {
    expect(splitAmountCents(10000, 3)).toEqual([3334, 3333, 3333]);
    expect(splitAmountCents(10001, 4).reduce((a, n) => a + n, 0)).toBe(10001);
  });
  it("handles one and zero", () => {
    expect(splitAmountCents(4200, 1)).toEqual([4200]);
    expect(splitAmountCents(4200, 0)).toEqual([]);
  });
});

describe("isUuid", () => {
  it("accepts UUIDs only", () => {
    expect(isUuid("0f8fad5b-d9cb-469f-a165-70867728950e")).toBe(true);
    expect(isUuid("not-a-uuid")).toBe(false);
    expect(isUuid("")).toBe(false);
  });
});

describe("sanitizeSearchQuery", () => {
  it("strips PostgREST filter syntax", () => {
    expect(sanitizeSearchQuery(' a,b(c)%d*e"f\\g:h ')).toBe("abcdefgh");
  });
});

describe("isPaidViaInvoice", () => {
  it("detects invoice payments", () => {
    expect(
      isPaidViaInvoice({ payment_method: "stripe", payment_intent_id: null, amount_paid_cents: 100 }),
    ).toBe(true);
    expect(
      isPaidViaInvoice({ payment_method: "stripe", payment_intent_id: "pi_1", amount_paid_cents: 100 }),
    ).toBe(false);
    expect(
      isPaidViaInvoice({ payment_method: "cash", payment_intent_id: null, amount_paid_cents: 100 }),
    ).toBe(false);
    expect(
      isPaidViaInvoice({ payment_method: "stripe", payment_intent_id: null, amount_paid_cents: null }),
    ).toBe(false);
  });
});
