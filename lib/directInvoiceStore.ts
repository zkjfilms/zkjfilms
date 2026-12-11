// Server-side storage and sending for direct (no-Stripe) invoices. Pure
// decisions live in lib/directInvoices.ts.
import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  invoicePageUrl,
  sumCents,
  summarizeDirectInvoice,
  type DirectMethod,
  type DirectSummary,
  type LineBookingInput,
  type RecordMethod,
  type SourceLine,
} from "@/lib/directInvoices";
import { directMethodEmailLines, type PaymentSettings } from "@/lib/paymentSettings";
import { sendDirectInvoiceEmail, sendInvoiceSentNotification } from "@/lib/email";
import { utcIsoToBusinessDate } from "@/lib/scheduling";

export type InvoicePaymentRow = {
  id: string;
  invoice_id: string;
  amount_cents: number;
  method: RecordMethod;
  received_on: string;
  note: string | null;
  created_at: string;
};

export type DirectInvoiceRow = {
  id: string;
  client_name: string;
  client_email: string;
  client_phone: string | null;
  booking_id: string | null;
  status: "open" | "paid" | "void";
  due_date: string | null;
  hosted_invoice_url: string | null;
  invoice_number: string;
  public_token: string;
  payment_methods: DirectMethod[];
  line_bookings: LineBookingInput[];
  source_lines: SourceLine[];
  booking_notes: string | null;
  location: string | null;
  deposit_cents: number | null;
  auto_reminders: boolean;
  paid_at: string | null;
  line_bookings_booked_at: string | null;
  booking_conflict: boolean;
  created_at: string;
  invoice_line_items: { id: string; description: string; amount_cents: number; sort_order: number }[];
  invoice_payments: InvoicePaymentRow[];
};

export const DIRECT_INVOICE_SELECT = "*, invoice_line_items(*), invoice_payments(*)";

export function newPublicToken(): string {
  return randomBytes(32).toString("base64url");
}

export function businessToday(): string {
  return utcIsoToBusinessDate(new Date().toISOString());
}

function sortRow(inv: DirectInvoiceRow): DirectInvoiceRow {
  return {
    ...inv,
    invoice_line_items: [...(inv.invoice_line_items ?? [])].sort((a, b) => a.sort_order - b.sort_order),
    invoice_payments: [...(inv.invoice_payments ?? [])].sort((a, b) => a.received_on.localeCompare(b.received_on)),
  };
}

export function directSummary(inv: DirectInvoiceRow, today: string): DirectSummary & { totalCents: number } {
  const totalCents = sumCents(inv.invoice_line_items);
  return {
    totalCents,
    ...summarizeDirectInvoice({ status: inv.status, totalCents, paidCents: sumCents(inv.invoice_payments), dueDate: inv.due_date, today }),
  };
}

export async function loadDirectInvoice(supabase: SupabaseClient, id: string): Promise<DirectInvoiceRow | null> {
  const { data, error } = await supabase
    .from("invoices")
    .select(DIRECT_INVOICE_SELECT)
    .eq("id", id)
    .eq("payment_provider", "direct")
    .maybeSingle();
  if (error) throw error;
  return data ? sortRow(data as DirectInvoiceRow) : null;
}

export async function loadDirectInvoiceByToken(supabase: SupabaseClient, token: string): Promise<DirectInvoiceRow | null> {
  const { data, error } = await supabase
    .from("invoices")
    .select(DIRECT_INVOICE_SELECT)
    .eq("public_token", token)
    .eq("payment_provider", "direct")
    .maybeSingle();
  if (error) throw error;
  return data ? sortRow(data as DirectInvoiceRow) : null;
}

export type DirectInvoiceInput = {
  clientName: string;
  clientEmail: string;
  clientPhone: string | null;
  bookingId: string | null;
  lineItems: { description: string; amountCents: number }[];
  sourceLines: SourceLine[];
  lineBookings: LineBookingInput[];
  bookingNotes: string | null;
  location: string | null;
  dueDate: string;
  methods: DirectMethod[];
  depositCents: number | null;
  autoReminders: boolean;
  // Bookings this invoice bills (sets bookings.invoice_id), as the Stripe
  // path does in lib/adminBookingInvoice.ts.
  billedBookingIds?: string[];
};

export async function createDirectInvoice(
  supabase: SupabaseClient,
  input: DirectInvoiceInput,
): Promise<{ ok: true; invoice: DirectInvoiceRow } | { ok: false; error: string }> {
  const { data: number, error: numberError } = await supabase.rpc("next_direct_invoice_number");
  if (numberError || typeof number !== "string") {
    console.error("next_direct_invoice_number failed:", numberError);
    return { ok: false, error: "Couldn't number the invoice." };
  }
  const token = newPublicToken();
  const { data: inserted, error: insertError } = await supabase
    .from("invoices")
    .insert({
      payment_provider: "direct",
      client_name: input.clientName,
      client_email: input.clientEmail,
      client_phone: input.clientPhone,
      booking_id: input.bookingId,
      status: "open",
      due_date: input.dueDate,
      invoice_number: number,
      public_token: token,
      hosted_invoice_url: invoicePageUrl(token),
      payment_methods: input.methods,
      line_bookings: input.lineBookings,
      source_lines: input.sourceLines,
      booking_notes: input.bookingNotes,
      location: input.lineBookings.length > 0 ? input.location : null,
      deposit_cents: input.depositCents,
      auto_reminders: input.autoReminders,
    })
    .select("id")
    .single();
  if (insertError || !inserted) {
    console.error("direct invoice insert failed:", insertError);
    return { ok: false, error: "Couldn't save the invoice." };
  }

  const { error: itemsError } = await supabase.from("invoice_line_items").insert(
    input.lineItems.map((item, index) => ({
      invoice_id: inserted.id,
      description: item.description.trim(),
      amount_cents: item.amountCents,
      sort_order: index,
    })),
  );
  if (itemsError) {
    // Everything is local, so roll back rather than leave a $0 invoice.
    console.error("direct invoice line items insert failed:", itemsError);
    await supabase.from("invoices").delete().eq("id", inserted.id);
    return { ok: false, error: "Couldn't save the invoice." };
  }

  if (input.billedBookingIds?.length) {
    const { error: linkError } = await supabase
      .from("bookings")
      .update({ invoice_id: inserted.id })
      .in("id", input.billedBookingIds);
    if (linkError) console.error(`bookings.invoice_id link failed for invoice ${inserted.id}:`, linkError);
  }

  const invoice = await loadDirectInvoice(supabase, inserted.id);
  if (!invoice) return { ok: false, error: "Couldn't load the saved invoice." };
  return { ok: true, invoice };
}

// Client email + owner copy. Never throws; reports whether the client copy went out.
export async function sendDirectInvoiceEmails(
  inv: DirectInvoiceRow,
  settings: PaymentSettings,
  opts: { updated: boolean },
): Promise<{ clientOk: boolean }> {
  const summary = directSummary(inv, businessToday());
  const url = inv.hosted_invoice_url!;
  const result = await sendDirectInvoiceEmail({
    clientName: inv.client_name,
    clientEmail: inv.client_email,
    invoiceUrl: url,
    details: {
      invoiceNumber: inv.invoice_number,
      items: inv.invoice_line_items.map((i) => ({ description: i.description, amountCents: i.amount_cents })),
      totalCents: summary.totalCents,
      dueDate: inv.due_date ? `${inv.due_date}T12:00:00Z` : null,
      location: inv.line_bookings.length > 0 ? inv.location : null,
    },
    methodLines: directMethodEmailLines(inv.payment_methods, settings, inv.invoice_number),
    depositCents: inv.deposit_cents,
    paidCents: summary.paidCents,
    balanceCents: summary.balanceCents,
    updated: opts.updated,
  });
  if (!result.ok) console.error("Direct invoice email failed:", result.error);
  const notify = await sendInvoiceSentNotification({
    clientName: inv.client_name,
    clientEmail: inv.client_email,
    hostedInvoiceUrl: url,
    clientEmailFailed: !result.ok,
  });
  if (!notify.ok) console.error("Invoice-sent admin notification failed:", notify.error);
  return { clientOk: result.ok };
}
