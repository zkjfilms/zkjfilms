// tests/paymentSettings.test.ts
import { describe, expect, it } from "vitest";
import {
  EMPTY_PAYMENT_SETTINGS,
  configuredMethods,
  defaultInvoiceProvider,
  directMethodEmailLines,
  isValidRoutingNumber,
  maskAccount,
  parsePaymentSettings,
  paymentSetupOf,
  rowToSettings,
  settingsToRow,
} from "@/lib/paymentSettings";

const full = {
  ...EMPTY_PAYMENT_SETTINGS,
  zelleContact: "pay@example.com",
  venmoHandle: "zach-photo",
  checkPayableTo: "Zach K. Johnson",
  checkMailAddress: "2101 W Broadway Ave, Suite 208, Columbia, MO 65203",
  bankName: "Example Bank",
  bankAccountName: "Zach K. Johnson",
  routingNumber: "011000015",
  accountNumber: "123456789",
  accountType: "checking" as const,
};

describe("routing numbers", () => {
  it("checks the ABA checksum", () => {
    expect(isValidRoutingNumber("011000015")).toBe(true);
    expect(isValidRoutingNumber("011000016")).toBe(false);
    expect(isValidRoutingNumber("12345678")).toBe(false);
  });
});

describe("parsePaymentSettings", () => {
  it("trims, strips @ from Venmo, blanks to null", () => {
    const parsed = parsePaymentSettings({ zelleContact: "  pay@example.com ", venmoHandle: "@zach-photo", extraInstructions: "" });
    expect(parsed).toMatchObject({ zelleContact: "pay@example.com", venmoHandle: "zach-photo", extraInstructions: null });
  });
  it("strips spaces from bank numbers", () => {
    expect(parsePaymentSettings({ ...full, routingNumber: "011 000 015", accountNumber: "1234 56789" }))
      .toMatchObject({ routingNumber: "011000015", accountNumber: "123456789" });
  });
  it("requires bank fields all-or-nothing", () => {
    expect(parsePaymentSettings({ bankName: "Example Bank" })).toHaveProperty("error");
  });
  it("requires check fields together", () => {
    expect(parsePaymentSettings({ checkPayableTo: "Zach" })).toHaveProperty("error");
  });
  it("rejects a bad routing number and Venmo handle", () => {
    expect(parsePaymentSettings({ ...full, routingNumber: "011000016" })).toHaveProperty("error");
    expect(parsePaymentSettings({ venmoHandle: "a b" })).toHaveProperty("error");
  });
  it("round-trips through the row shape", () => {
    const parsed = parsePaymentSettings(full);
    expect("error" in parsed).toBe(false);
    expect(rowToSettings(settingsToRow(parsed as typeof full))).toEqual(full);
  });
});

describe("configured methods and default provider", () => {
  it("lists only complete methods", () => {
    expect(configuredMethods(EMPTY_PAYMENT_SETTINGS)).toEqual([]);
    expect(configuredMethods(full)).toEqual(["zelle", "venmo", "check", "bank_transfer"]);
  });
  it("defaults to direct once anything is configured", () => {
    expect(defaultInvoiceProvider(EMPTY_PAYMENT_SETTINGS)).toBe("stripe");
    expect(defaultInvoiceProvider(full)).toBe("direct");
    expect(defaultInvoiceProvider({ ...full, defaultInvoiceProvider: "stripe" })).toBe("stripe");
    // Explicit "direct" with nothing configured can't work — fall back.
    expect(defaultInvoiceProvider({ ...EMPTY_PAYMENT_SETTINGS, defaultInvoiceProvider: "direct" })).toBe("stripe");
  });
  it("paymentSetupOf exposes no numbers", () => {
    expect(paymentSetupOf(full)).toEqual({ configuredMethods: ["zelle", "venmo", "check", "bank_transfer"], defaultProvider: "direct" });
  });
});

describe("email lines never carry bank numbers", () => {
  it("describes each method", () => {
    const lines = directMethodEmailLines(["zelle", "venmo", "check", "bank_transfer"], full, "ZKJ-0001");
    const joined = lines.join("\n");
    expect(joined).toContain("Zelle: pay@example.com");
    expect(joined).toContain("Venmo: @zach-photo");
    expect(joined).toContain("Check: payable to Zach K. Johnson");
    expect(joined).toContain("Bank transfer: account details are on your invoice page");
    expect(joined).not.toContain("011000015");
    expect(joined).not.toContain("123456789");
  });
  it("masks account numbers", () => {
    expect(maskAccount("123456789")).toBe("••••6789");
  });
});
