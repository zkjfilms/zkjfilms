// The owner's own payment details for direct invoices (single row in
// payment_settings). Pure — the DB read/write is lib/paymentSettingsStore.ts.
// Bank numbers only ever render on /invoice/[token] and the admin page,
// never in email: directMethodEmailLines is the only email-facing output.
import { METHOD_LABELS, type DirectMethod, type InvoiceProvider } from "@/lib/directInvoices";

export type PaymentSettings = {
  zelleContact: string | null;
  venmoHandle: string | null;
  checkPayableTo: string | null;
  checkMailAddress: string | null;
  bankName: string | null;
  bankAccountName: string | null;
  routingNumber: string | null;
  accountNumber: string | null;
  accountType: "checking" | "savings" | null;
  extraInstructions: string | null;
  defaultInvoiceProvider: InvoiceProvider | null;
};

export const EMPTY_PAYMENT_SETTINGS: PaymentSettings = {
  zelleContact: null,
  venmoHandle: null,
  checkPayableTo: null,
  checkMailAddress: null,
  bankName: null,
  bankAccountName: null,
  routingNumber: null,
  accountNumber: null,
  accountType: null,
  extraInstructions: null,
  defaultInvoiceProvider: null,
};

type Row = Record<string, unknown>;
const s = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

export function rowToSettings(row: Row | null | undefined): PaymentSettings {
  if (!row) return { ...EMPTY_PAYMENT_SETTINGS };
  const accountType = row.account_type === "checking" || row.account_type === "savings" ? row.account_type : null;
  const provider = row.default_invoice_provider === "stripe" || row.default_invoice_provider === "direct" ? row.default_invoice_provider : null;
  return {
    zelleContact: s(row.zelle_contact),
    venmoHandle: s(row.venmo_handle),
    checkPayableTo: s(row.check_payable_to),
    checkMailAddress: s(row.check_mail_address),
    bankName: s(row.bank_name),
    bankAccountName: s(row.bank_account_name),
    routingNumber: s(row.routing_number),
    accountNumber: s(row.account_number),
    accountType,
    extraInstructions: s(row.extra_instructions),
    defaultInvoiceProvider: provider,
  };
}

export function settingsToRow(x: PaymentSettings): Row {
  return {
    zelle_contact: x.zelleContact,
    venmo_handle: x.venmoHandle,
    check_payable_to: x.checkPayableTo,
    check_mail_address: x.checkMailAddress,
    bank_name: x.bankName,
    bank_account_name: x.bankAccountName,
    routing_number: x.routingNumber,
    account_number: x.accountNumber,
    account_type: x.accountType,
    extra_instructions: x.extraInstructions,
    default_invoice_provider: x.defaultInvoiceProvider,
  };
}

// ABA routing checksum: 3·(d1+d4+d7) + 7·(d2+d5+d8) + (d3+d6+d9) ≡ 0 (mod 10).
export function isValidRoutingNumber(n: string): boolean {
  if (!/^\d{9}$/.test(n)) return false;
  const d = n.split("").map(Number);
  return (3 * (d[0] + d[3] + d[6]) + 7 * (d[1] + d[4] + d[7]) + (d[2] + d[5] + d[8])) % 10 === 0;
}

export function parsePaymentSettings(body: unknown): PaymentSettings | { error: string } {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return { error: "Invalid settings." };
  const b = body as Row;
  const text = (key: string, max: number): string | null | { error: string } => {
    const v = b[key];
    if (v === undefined || v === null) return null;
    if (typeof v !== "string") return { error: "Invalid settings." };
    const t = v.trim();
    if (t.length > max) return { error: `Keep each field under ${max} characters.` };
    return t || null;
  };
  const fields: [keyof PaymentSettings, number][] = [
    ["zelleContact", 200], ["venmoHandle", 200], ["checkPayableTo", 200], ["checkMailAddress", 300],
    ["bankName", 200], ["bankAccountName", 200], ["routingNumber", 40], ["accountNumber", 40], ["extraInstructions", 500],
  ];
  const out: PaymentSettings = { ...EMPTY_PAYMENT_SETTINGS };
  for (const [key, max] of fields) {
    const v = text(key, max);
    if (v !== null && typeof v === "object") return v;
    (out as Record<string, unknown>)[key] = v;
  }

  if (out.venmoHandle) {
    out.venmoHandle = out.venmoHandle.replace(/^@/, "");
    if (!/^[A-Za-z0-9_-]{5,30}$/.test(out.venmoHandle)) return { error: "Venmo handle should look like @your-name." };
  }
  if (out.routingNumber) out.routingNumber = out.routingNumber.replace(/[\s-]/g, "");
  if (out.accountNumber) out.accountNumber = out.accountNumber.replace(/[\s-]/g, "");

  const bank = [out.bankName, out.bankAccountName, out.routingNumber, out.accountNumber];
  if (bank.some(Boolean) && !bank.every(Boolean)) return { error: "Fill in all bank transfer fields, or leave them all blank." };
  if (out.routingNumber && !isValidRoutingNumber(out.routingNumber)) {
    return { error: "That routing number doesn't look right — check it against a check or your bank's website." };
  }
  if (out.accountNumber && !/^\d{4,17}$/.test(out.accountNumber)) return { error: "Account numbers are 4–17 digits." };
  if (Boolean(out.checkPayableTo) !== Boolean(out.checkMailAddress)) {
    return { error: "For checks, fill in both who to pay and where to mail it." };
  }

  if (b.accountType !== undefined && b.accountType !== null && b.accountType !== "") {
    if (b.accountType !== "checking" && b.accountType !== "savings") return { error: "Invalid account type." };
    out.accountType = b.accountType;
  }
  if (b.defaultInvoiceProvider !== undefined && b.defaultInvoiceProvider !== null && b.defaultInvoiceProvider !== "") {
    if (b.defaultInvoiceProvider !== "stripe" && b.defaultInvoiceProvider !== "direct") return { error: "Invalid default." };
    out.defaultInvoiceProvider = b.defaultInvoiceProvider;
  }
  return out;
}

export function configuredMethods(x: PaymentSettings): DirectMethod[] {
  const out: DirectMethod[] = [];
  if (x.zelleContact) out.push("zelle");
  if (x.venmoHandle) out.push("venmo");
  if (x.checkPayableTo && x.checkMailAddress) out.push("check");
  if (x.bankName && x.bankAccountName && x.routingNumber && x.accountNumber) out.push("bank_transfer");
  return out;
}

export function defaultInvoiceProvider(x: PaymentSettings): InvoiceProvider {
  const anyDirect = configuredMethods(x).length > 0;
  if (x.defaultInvoiceProvider === "stripe") return "stripe";
  return anyDirect ? "direct" : "stripe";
}

export type PaymentSetup = { configuredMethods: DirectMethod[]; defaultProvider: InvoiceProvider };

export function paymentSetupOf(x: PaymentSettings): PaymentSetup {
  return { configuredMethods: configuredMethods(x), defaultProvider: defaultInvoiceProvider(x) };
}

export function maskAccount(n: string): string {
  return `••••${n.slice(-4)}`;
}

// Email-safe "how to pay" lines. Never includes routing/account numbers.
export function directMethodEmailLines(methods: DirectMethod[], x: PaymentSettings, invoiceNumber: string): string[] {
  const lines: string[] = [];
  for (const m of methods) {
    if (m === "zelle" && x.zelleContact) lines.push(`Zelle: ${x.zelleContact}`);
    if (m === "venmo" && x.venmoHandle) lines.push(`Venmo: @${x.venmoHandle}`);
    if (m === "check" && x.checkPayableTo && x.checkMailAddress) {
      lines.push(`Check: payable to ${x.checkPayableTo}, mailed to ${x.checkMailAddress}`);
    }
    if (m === "bank_transfer") lines.push(`${METHOD_LABELS.bank_transfer}: account details are on your invoice page`);
  }
  lines.push(`Please include ${invoiceNumber} in the payment memo.`);
  return lines;
}
