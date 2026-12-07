import { describe, it, expect } from "vitest";
import {
  parseAdminBookingPayload,
  parseAdminBookingUpdate,
  seriesDates,
  paymentStatus,
  pickCoveringInvoice,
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
      force: false,
    });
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
  it("covers cases", () => {
    expect(paymentStatus({ amount_paid_cents: 15000, payment_method: "cash" }, [])).toEqual({
      kind: "paid",
      amountCents: 15000,
      method: "cash",
    });
    const none = { amount_paid_cents: null, payment_method: null };
    expect(paymentStatus(none, [{ status: "paid", hosted_invoice_url: "u" }])).toEqual({
      kind: "paid",
      amountCents: null,
      method: "stripe",
    });
    expect(paymentStatus(none, [{ status: "open", hosted_invoice_url: "u" }])).toEqual({
      kind: "invoiced",
      url: "u",
    });
    expect(paymentStatus(none, [{ status: "void", hosted_invoice_url: "u" }])).toEqual({
      kind: "free",
    });
    expect(paymentStatus(none, [])).toEqual({ kind: "free" });
  });
});

describe("paymentStatus with a series invoice", () => {
  const none = { amount_paid_cents: null, payment_method: null };
  it("uses a sibling's open invoice", () => {
    expect(paymentStatus(none, [], { status: "open", hosted_invoice_url: "s" })).toEqual({
      kind: "invoiced",
      url: "s",
      viaSeries: true,
    });
  });
  it("uses a sibling's paid invoice", () => {
    expect(paymentStatus(none, [], { status: "paid", hosted_invoice_url: "s" })).toEqual({
      kind: "paid",
      amountCents: null,
      method: "stripe",
      viaSeries: true,
    });
  });
  it("prefers the booking's own state", () => {
    expect(
      paymentStatus({ amount_paid_cents: 500, payment_method: "stripe" }, [], {
        status: "paid",
        hosted_invoice_url: "s",
      }),
    ).toEqual({ kind: "paid", amountCents: 500, method: "stripe" });
    expect(
      paymentStatus(none, [{ status: "open", hosted_invoice_url: "o" }], {
        status: "paid",
        hosted_invoice_url: "s",
      }),
    ).toEqual({ kind: "invoiced", url: "o" });
  });
});

describe("pickCoveringInvoice", () => {
  const b = { id: "b2", start_time: "2026-12-13T17:00:00.000Z" };
  const inv = (booking_id: string, status: string, linkedStartTime: string) => ({
    booking_id,
    status,
    linkedStartTime,
  });
  it("returns null with nothing live", () => {
    expect(pickCoveringInvoice(b, [])).toBeNull();
    expect(pickCoveringInvoice(b, [inv("b2", "void", b.start_time)])).toBeNull();
  });
  it("prefers the booking's own invoice", () => {
    const own = inv("b2", "open", b.start_time);
    const sib = inv("b1", "paid", "2026-12-06T17:00:00.000Z");
    expect(pickCoveringInvoice(b, [sib, own])).toEqual({ invoice: own, viaSeries: false });
  });
  it("uses an earlier sibling's invoice", () => {
    const sib = inv("b1", "open", "2026-12-06T17:00:00.000Z");
    expect(pickCoveringInvoice(b, [sib])).toEqual({ invoice: sib, viaSeries: true });
  });
  it("ignores a later sibling's invoice", () => {
    expect(pickCoveringInvoice(b, [inv("b3", "open", "2026-12-20T17:00:00.000Z")])).toBeNull();
  });
  it("prefers paid over open", () => {
    const open = inv("b1", "open", "2026-12-06T17:00:00.000Z");
    const paid = inv("b0", "paid", "2026-11-29T17:00:00.000Z");
    expect(pickCoveringInvoice(b, [open, paid])?.invoice).toBe(paid);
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
