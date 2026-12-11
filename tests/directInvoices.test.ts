import { describe, expect, it } from "vitest";
import {
  addDaysToDate,
  daysBetween,
  invoiceBalanceCents,
  overdueDirectInvoices,
  bookingThresholdReached,
  canVoidDirect,
  directEditMode,
  directStatusLabel,
  formInitialFromInvoice,
  invoicePageUrl,
  parseDirectOptions,
  parseExportRange,
  parseLimitedEdit,
  parsePaymentReport,
  parseRecordPayment,
  paymentsCsv,
  pendingFromDirectInvoice,
  pickReminder,
  reminderForInvoice,
  shouldBookLines,
  sumCents,
  summarizeDirectInvoice,
  type DirectMethod,
  type ReminderKind,
} from "@/lib/directInvoices";

const TODAY = "2026-12-10";

describe("sumCents", () => {
  it("sums and tolerates null", () => {
    expect(sumCents([{ amount_cents: 100 }, { amount_cents: 250 }])).toBe(350);
    expect(sumCents(null)).toBe(0);
  });
});

describe("summarizeDirectInvoice", () => {
  const base = { status: "open", totalCents: 120000, paidCents: 0, dueDate: "2026-12-20", today: TODAY };
  it("open with full balance", () => {
    expect(summarizeDirectInvoice(base)).toEqual({ status: "open", paidCents: 0, balanceCents: 120000, overdue: false });
  });
  it("partial", () => {
    expect(summarizeDirectInvoice({ ...base, paidCents: 60000 })).toMatchObject({ status: "partial", balanceCents: 60000 });
  });
  it("paid when balance hits zero even if status lags", () => {
    expect(summarizeDirectInvoice({ ...base, paidCents: 120000 })).toMatchObject({ status: "paid", balanceCents: 0 });
  });
  it("overdue only after the due date, never when paid or void", () => {
    expect(summarizeDirectInvoice({ ...base, dueDate: "2026-12-09" }).overdue).toBe(true);
    expect(summarizeDirectInvoice({ ...base, dueDate: TODAY }).overdue).toBe(false);
    expect(summarizeDirectInvoice({ ...base, dueDate: "2026-12-09", status: "void" })).toMatchObject({ status: "void", overdue: false });
  });
});

describe("booking threshold", () => {
  it("needs a payment; deposit sets the bar", () => {
    expect(bookingThresholdReached(0, null)).toBe(false);
    expect(bookingThresholdReached(1, null)).toBe(true);
    expect(bookingThresholdReached(29999, 30000)).toBe(false);
    expect(bookingThresholdReached(30000, 30000)).toBe(true);
  });
  it("books exactly once", () => {
    const p = { paidCents: 30000, depositCents: 30000, lineBookingsBookedAt: null, lineBookingCount: 2 };
    expect(shouldBookLines(p)).toBe(true);
    expect(shouldBookLines({ ...p, lineBookingsBookedAt: "2026-12-10T00:00:00Z" })).toBe(false);
    expect(shouldBookLines({ ...p, lineBookingCount: 0 })).toBe(false);
  });
});

describe("addDaysToDate", () => {
  it("crosses month and year", () => {
    expect(addDaysToDate("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDaysToDate("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("parseRecordPayment", () => {
  const ok = { amountCents: 50000, method: "zelle", receivedOn: TODAY, note: " first half ", sendReceipt: true };
  it("parses", () => {
    expect(parseRecordPayment(ok, 120000, TODAY)).toEqual({
      amountCents: 50000, method: "zelle", receivedOn: TODAY, note: "first half", sendReceipt: true,
    });
  });
  it("rejects overpayment, bad method, future date, long note", () => {
    expect(parseRecordPayment({ ...ok, amountCents: 120001 }, 120000, TODAY)).toHaveProperty("error");
    expect(parseRecordPayment({ ...ok, method: "stripe" }, 120000, TODAY)).toHaveProperty("error");
    expect(parseRecordPayment({ ...ok, receivedOn: "2026-12-11" }, 120000, TODAY)).toHaveProperty("error");
    expect(parseRecordPayment({ ...ok, note: "x".repeat(301) }, 120000, TODAY)).toHaveProperty("error");
  });
  it("defaults sendReceipt to true", () => {
    const rest: Record<string, unknown> = { ...ok };
    delete rest.sendReceipt;
    expect(parseRecordPayment(rest, 120000, TODAY)).toMatchObject({ sendReceipt: true });
  });
});

describe("parseDirectOptions", () => {
  const configured = ["zelle", "check", "bank_transfer"] as const;
  it("parses and dedupes", () => {
    expect(parseDirectOptions({ methods: ["zelle", "zelle", "check"], depositCents: 30000, autoReminders: false }, 120000, [...configured]))
      .toEqual({ methods: ["zelle", "check"], depositCents: 30000, autoReminders: false });
  });
  it("requires a configured method and a sane deposit", () => {
    expect(parseDirectOptions({ methods: [] }, 1000, [...configured])).toHaveProperty("error");
    expect(parseDirectOptions({ methods: ["venmo"] }, 1000, [...configured])).toHaveProperty("error");
    expect(parseDirectOptions({ methods: ["zelle"], depositCents: 1001 }, 1000, [...configured])).toHaveProperty("error");
  });
  it("defaults autoReminders on and deposit off", () => {
    expect(parseDirectOptions({ methods: ["zelle"] }, 1000, [...configured])).toEqual({ methods: ["zelle"], depositCents: null, autoReminders: true });
  });
});

describe("edit rules", () => {
  it("full edit only with no payments and nothing booked", () => {
    expect(directEditMode({ paymentCount: 0, lineBookingsBookedAt: null })).toBe("full");
    expect(directEditMode({ paymentCount: 1, lineBookingsBookedAt: null })).toBe("limited");
    expect(directEditMode({ paymentCount: 0, lineBookingsBookedAt: "2026-12-10T00:00:00Z" })).toBe("limited");
  });
  it("limited edit parses only provided fields", () => {
    expect(parseLimitedEdit({ autoReminders: false }, ["zelle"])).toEqual({ autoReminders: false });
    expect(parseLimitedEdit({ dueDate: "2027-01-05", methods: ["zelle"] }, ["zelle"])).toEqual({ dueDate: "2027-01-05", methods: ["zelle"] });
    expect(parseLimitedEdit({ methods: ["venmo"] }, ["zelle"])).toHaveProperty("error");
    expect(parseLimitedEdit({}, ["zelle"])).toHaveProperty("error");
  });
  it("void only while open with no payments", () => {
    expect(canVoidDirect({ status: "open", paymentCount: 0 })).toEqual({ ok: true });
    expect(canVoidDirect({ status: "open", paymentCount: 1 }).ok).toBe(false);
    expect(canVoidDirect({ status: "paid", paymentCount: 0 }).ok).toBe(false);
  });
});

describe("parsePaymentReport", () => {
  const allowed = ["zelle", "check"] as const;
  it("parses", () => {
    expect(parsePaymentReport({ method: "zelle", amountCents: 60000, note: " sent from Jane's account " }, [...allowed]))
      .toEqual({ kind: "report", method: "zelle", amountCents: 60000, note: "sent from Jane's account" });
  });
  it("flags the honeypot as spam", () => {
    expect(parsePaymentReport({ method: "zelle", website: "http://spam" }, [...allowed])).toEqual({ kind: "spam" });
  });
  it("rejects methods the invoice doesn't offer", () => {
    expect(parsePaymentReport({ method: "venmo" }, [...allowed])).toHaveProperty("error");
  });
});

describe("pickReminder", () => {
  const base = { dueDate: "2026-12-20", createdOn: "2026-12-01", sent: [], paused: false };
  it("before_due from 3 days before", () => {
    expect(pickReminder({ ...base, today: "2026-12-16" })).toBeNull();
    expect(pickReminder({ ...base, today: "2026-12-17" })).toBe("before_due");
  });
  it("skips before_due when created inside the window", () => {
    expect(pickReminder({ ...base, createdOn: "2026-12-18", today: "2026-12-18" })).toBeNull();
  });
  it("overdue_1 the day after due, overdue_7 a week after", () => {
    expect(pickReminder({ ...base, today: "2026-12-21", sent: ["before_due"] })).toBe("overdue_1");
    expect(pickReminder({ ...base, today: "2026-12-27", sent: ["before_due", "overdue_1"] })).toBe("overdue_7");
  });
  it("sends only the latest applicable kind and never repeats", () => {
    expect(pickReminder({ ...base, today: "2026-12-30" })).toBe("overdue_7");
    expect(pickReminder({ ...base, today: "2026-12-22", sent: ["overdue_1"] })).toBeNull();
    expect(pickReminder({ ...base, today: "2027-01-30", sent: ["overdue_7"] })).toBeNull();
  });
  it("pauses", () => {
    expect(pickReminder({ ...base, today: "2026-12-21", paused: true })).toBeNull();
  });
});

describe("paymentsCsv", () => {
  it("quotes, neutralizes formulas, formats amounts", () => {
    const csv = paymentsCsv([
      { receivedOn: "2026-12-10", invoiceNumber: "ZKJ-0001", clientName: "Smith, Jane", method: "zelle", amountCents: 60050, note: "=HYPERLINK(1)" },
    ]);
    expect(csv).toBe(
      "Date received,Invoice,Client,Method,Amount,Note\r\n" +
        '2026-12-10,ZKJ-0001,"Smith, Jane",Zelle,600.50,\'=HYPERLINK(1)\r\n',
    );
  });
});

describe("urls and pending bookings", () => {
  it("builds the invoice page url", () => {
    expect(invoicePageUrl("abc")).toBe("https://zkjfilms.com/invoice/abc");
  });
  it("maps stored line bookings to pending bookings", () => {
    expect(
      pendingFromDirectInvoice(
        { line_bookings: [{ appointmentTypeId: "t1", date: "2026-12-20", startTime: "10:00" }], client_phone: null, booking_notes: "bring props", location: null },
        "Studio",
      ),
    ).toEqual([{ appointmentTypeId: "t1", date: "2026-12-20", startTime: "10:00", clientPhone: "", notes: "bring props", location: "Studio" }]);
  });
});

describe("directStatusLabel", () => {
  const s = { paidCents: 0, balanceCents: 0, overdue: false };
  it("labels each state", () => {
    expect(directStatusLabel({ ...s, status: "void" })).toBe("Void");
    expect(directStatusLabel({ ...s, status: "paid" })).toBe("Paid");
    expect(directStatusLabel({ ...s, status: "open", balanceCents: 120000 })).toBe("Open");
    expect(directStatusLabel({ ...s, status: "partial", paidCents: 60000, balanceCents: 60000 })).toBe("Partial · $600.00 due");
    expect(directStatusLabel({ ...s, status: "partial", paidCents: 60000, balanceCents: 60000, overdue: true })).toBe(
      "Overdue · $600.00 due",
    );
    expect(directStatusLabel({ ...s, status: "open", balanceCents: 120000, overdue: true })).toBe("Overdue · $1,200.00 due");
  });
});

describe("formInitialFromInvoice", () => {
  const inv = {
    payment_provider: "direct" as const,
    client_name: "Jane Smith",
    client_email: "jane@example.com",
    client_phone: "9015550100",
    booking_id: "b1",
    due_date: "2027-01-09",
    location: "Studio",
    booking_notes: "Bring props",
    payment_methods: ["zelle", "venmo"] as DirectMethod[],
    deposit_cents: 20000,
    auto_reminders: false,
    source_lines: [
      {
        description: "Portraits",
        date: "2027-01-02",
        amountCents: 50000,
        booking: { appointmentTypeId: "t1", date: "2027-01-02", startTime: "10:00" },
      },
    ],
    invoice_line_items: [{ description: "Jan 2 — Portraits", amount_cents: 50000, sort_order: 0 }],
  };

  it("edit keeps everything", () => {
    expect(formInitialFromInvoice(inv, "edit", ["zelle", "venmo"])).toEqual({
      provider: "direct",
      clientName: "Jane Smith",
      clientEmail: "jane@example.com",
      clientPhone: "9015550100",
      bookingId: "b1",
      lines: inv.source_lines,
      dueDate: "2027-01-09",
      location: "Studio",
      notes: "Bring props",
      methods: ["zelle", "venmo"],
      depositCents: 20000,
      autoReminders: false,
    });
  });

  it("duplicate drops dates, bookings, the linked booking and the deposit", () => {
    const d = formInitialFromInvoice(inv, "duplicate", ["zelle", "venmo"]);
    expect(d.lines).toEqual([{ description: "Portraits", date: null, amountCents: 50000, booking: null }]);
    expect(d).toMatchObject({ bookingId: null, dueDate: "", location: "", notes: "", depositCents: null, clientName: "Jane Smith" });
  });

  it("falls back to stored line items (Stripe rows) and to the configured methods", () => {
    const stripe = { ...inv, payment_provider: "stripe" as const, source_lines: null, payment_methods: null };
    const d = formInitialFromInvoice(stripe, "duplicate", ["zelle"]);
    expect(d.provider).toBe("stripe");
    expect(d.lines).toEqual([{ description: "Jan 2 — Portraits", date: null, amountCents: 50000, booking: null }]);
    expect(d.methods).toEqual(["zelle"]);
  });

  it("drops methods that are no longer set up", () => {
    expect(formInitialFromInvoice(inv, "edit", ["zelle"]).methods).toEqual(["zelle"]);
  });
});

describe("reminderForInvoice", () => {
  const base = {
    dueDate: "2026-12-20" as string | null,
    createdAt: "2026-12-01T18:00:00Z",
    today: "2026-12-21",
    totalCents: 10000,
    paidCents: 0,
    sent: [] as ReminderKind[],
    openReports: 0,
  };
  it("picks the reminder that's due", () => {
    expect(reminderForInvoice(base)).toBe("overdue_1");
  });
  it("sends nothing without a due date or a balance", () => {
    expect(reminderForInvoice({ ...base, dueDate: null })).toBeNull();
    expect(reminderForInvoice({ ...base, paidCents: 10000 })).toBeNull();
  });
  it("pauses while a client payment report is open", () => {
    expect(reminderForInvoice({ ...base, openReports: 1 })).toBeNull();
  });
  it("uses the business-time creation date", () => {
    // 03:00 UTC on Dec 18 is still Dec 17 in Chicago — the before_due day itself.
    expect(reminderForInvoice({ ...base, today: "2026-12-17", createdAt: "2026-12-18T03:00:00Z" })).toBe("before_due");
  });
});

describe("dashboard helpers", () => {
  const row = (o: Record<string, unknown>) => ({
    id: "i1",
    payment_provider: "direct",
    client_name: "Jane",
    invoice_number: "ZKJ-0001",
    due_date: "2026-12-01",
    invoice_line_items: [{ amount_cents: 10000 }],
    invoice_payments: [{ amount_cents: 2500 }],
    ...o,
  });
  it("balance subtracts payments; Stripe rows have none", () => {
    expect(invoiceBalanceCents(row({}))).toBe(7500);
    expect(invoiceBalanceCents({ invoice_line_items: [{ amount_cents: 10000 }] })).toBe(10000);
  });
  it("daysBetween counts calendar days", () => {
    expect(daysBetween("2026-12-01", "2026-12-10")).toBe(9);
    expect(daysBetween("2026-12-31", "2027-01-01")).toBe(1);
    expect(daysBetween("2026-03-07", "2026-03-09")).toBe(2); // across DST
  });
  it("lists overdue direct invoices with a balance, most overdue first", () => {
    const rows = [
      row({}),
      row({ id: "i2", due_date: "2026-11-20", invoice_number: "ZKJ-0002" }),
      row({ id: "i3", due_date: "2026-12-10" }), // due today: not overdue
      row({ id: "i4", invoice_payments: [{ amount_cents: 10000 }] }), // paid off
      row({ id: "i5", payment_provider: "stripe" }),
      row({ id: "i6", due_date: null }),
    ];
    expect(overdueDirectInvoices(rows, "2026-12-10")).toEqual([
      { id: "i2", clientName: "Jane", invoiceNumber: "ZKJ-0002", balanceCents: 7500, daysOverdue: 20 },
      { id: "i1", clientName: "Jane", invoiceNumber: "ZKJ-0001", balanceCents: 7500, daysOverdue: 9 },
    ]);
  });
});

describe("parseExportRange", () => {
  it("defaults to this calendar year through today", () => {
    expect(parseExportRange({ from: null, to: null }, "2026-12-10")).toEqual({ from: "2026-01-01", to: "2026-12-10" });
    expect(parseExportRange({ from: "", to: "" }, "2026-12-10")).toEqual({ from: "2026-01-01", to: "2026-12-10" });
  });
  it("accepts a valid range", () => {
    expect(parseExportRange({ from: "2025-01-01", to: "2025-12-31" }, "2026-12-10")).toEqual({ from: "2025-01-01", to: "2025-12-31" });
  });
  it("rejects bad or backwards dates", () => {
    expect(parseExportRange({ from: "1/1/2026", to: null }, "2026-12-10")).toHaveProperty("error");
    expect(parseExportRange({ from: "2026-12-01", to: "2026-11-01" }, "2026-12-10")).toHaveProperty("error");
  });
});
