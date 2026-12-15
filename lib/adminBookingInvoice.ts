import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseClient } from "@/lib/supabase";
import { createInvoice, voidInvoice } from "@/lib/invoices";
import { sendInvoiceEmail, sendInvoiceSentNotification } from "@/lib/email";
import { formatTimeRange } from "@/lib/format";
import { addDaysToDate, DEFAULT_DUE_DAYS, type InvoiceProvider } from "@/lib/directInvoices";
import { configuredMethods } from "@/lib/paymentSettings";
import { getPaymentSettings } from "@/lib/paymentSettingsStore";
import { createDirectInvoice, sendDirectInvoiceEmails, businessToday } from "@/lib/directInvoiceStore";
import { SHARED_INVOICE_KEPT_OPEN, DIRECT_INVOICE_HAS_PAYMENTS } from "@/lib/adminBooking";
import { withEmailRefs } from "@/lib/emailLog";

// One Stripe invoice covering one or more admin-created bookings (a repeat
// series gets a single invoice with a line item per session). Shared by the
// create route and the detail page's "Send invoice" action. Never throws.
export async function invoiceAdminBookings(p: {
  bookings: { id: string; start_time: string; end_time: string; typeName: string }[];
  clientName: string;
  clientEmail: string;
  clientPhone: string | null;
  amountCentsEach: number;
  dueDate: string | null;
  provider: InvoiceProvider;
}): Promise<{ ok: true; hostedInvoiceUrl: string } | { ok: false; error: string }> {
  try {
    if (p.bookings.length === 0) return { ok: false, error: "No bookings to invoice." };
    const lineItems = p.bookings.map((b) => ({
      description: `${formatTimeRange(b.start_time, b.end_time)} — ${b.typeName}`,
      amountCents: p.amountCentsEach,
    }));
    if (p.provider === "direct") return await invoiceBookingsDirect(p, lineItems);

    const created = await createInvoice({
      clientName: p.clientName,
      clientEmail: p.clientEmail,
      bookingId: p.bookings[0].id,
      lineItems,
      dueDate: p.dueDate,
      clientPhone: p.clientPhone,
      billingAddress: null,
    });

    const supabase = getSupabaseClient();
    const { data: invoice, error: insertError } = await supabase
      .from("invoices")
      .insert({
        client_name: p.clientName,
        client_email: p.clientEmail,
        booking_id: p.bookings[0].id,
        stripe_invoice_id: created.stripeInvoiceId,
        stripe_customer_id: created.stripeCustomerId,
        status: "open" as const,
        due_date: p.dueDate,
        hosted_invoice_url: created.hostedInvoiceUrl,
      })
      .select()
      .single();
    if (insertError) {
      console.error("invoices insert failed (Stripe invoice already created):", insertError);
      return { ok: false, error: "Invoice created in Stripe but failed to save locally." };
    }

    // Record exactly which bookings this invoice bills — coverage, payment
    // recording and cancel-voiding all key off bookings.invoice_id.
    // invoices.booking_id stays the first booking for compatibility.
    const { error: linkError } = await supabase
      .from("bookings")
      .update({ invoice_id: invoice.id })
      .in(
        "id",
        p.bookings.map((b) => b.id),
      );
    if (linkError) {
      console.error(`bookings.invoice_id link failed for invoice ${invoice.id}:`, linkError);
    }

    const { error: lineItemsError } = await supabase.from("invoice_line_items").insert(
      lineItems.map((item, index) => ({
        invoice_id: invoice.id,
        description: item.description.trim(),
        amount_cents: item.amountCents,
        sort_order: index,
      })),
    );
    if (lineItemsError) console.error("invoice_line_items insert failed:", lineItemsError);

    const emailResult = await withEmailRefs({ invoiceId: invoice.id, bookingId: p.bookings[0]?.id ?? null }, () =>
      sendInvoiceEmail({
      clientName: p.clientName,
      clientEmail: p.clientEmail,
      hostedInvoiceUrl: created.hostedInvoiceUrl,
      details: {
        invoiceNumber: created.invoiceNumber,
        items: lineItems,
        totalCents: lineItems.reduce((sum, item) => sum + item.amountCents, 0),
        dueDate: created.dueDateIso,
        location: null,
      },
    }),
    );
    if (!emailResult.ok) {
      console.error("Invoice email failed (invoice still created):", emailResult.error);
    }

    const notifyResult = await sendInvoiceSentNotification({
      clientName: p.clientName,
      clientEmail: p.clientEmail,
      hostedInvoiceUrl: created.hostedInvoiceUrl,
      clientEmailFailed: !emailResult.ok,
    });
    if (!notifyResult.ok) {
      console.error("Invoice-sent admin notification failed:", notifyResult.error);
    }

    return { ok: true, hostedInvoiceUrl: created.hostedInvoiceUrl };
  } catch (err) {
    console.error("Admin booking invoice failed:", err);
    return { ok: false, error: "Failed to create the invoice." };
  }
}

// Direct (no-Stripe) version: same line items and bookings.invoice_id link,
// so coverage, cancel-voiding and booking-paid recording keep working.
// The sessions already exist, so the invoice carries no line_bookings.
async function invoiceBookingsDirect(
  p: Parameters<typeof invoiceAdminBookings>[0],
  lineItems: { description: string; amountCents: number }[],
): Promise<{ ok: true; hostedInvoiceUrl: string } | { ok: false; error: string }> {
  const supabase = getSupabaseClient();
  const settings = await getPaymentSettings(supabase);
  const methods = configuredMethods(settings);
  if (methods.length === 0) return { ok: false, error: "Set up a payment method in Payment details first." };
  const created = await createDirectInvoice(supabase, {
    clientName: p.clientName,
    clientEmail: p.clientEmail,
    clientPhone: p.clientPhone,
    bookingId: p.bookings[0].id,
    lineItems,
    sourceLines: lineItems.map((i) => ({ description: i.description, date: null, amountCents: i.amountCents, booking: null })),
    lineBookings: [],
    bookingNotes: null,
    location: null,
    dueDate: p.dueDate ?? addDaysToDate(businessToday(), DEFAULT_DUE_DAYS),
    methods,
    depositCents: null,
    autoReminders: true,
    billedBookingIds: p.bookings.map((b) => b.id),
  });
  if (!created.ok) return { ok: false, error: created.error };
  const sent = await sendDirectInvoiceEmails(created.invoice, settings, { updated: false });
  if (!sent.clientOk) console.error(`Direct invoice ${created.invoice.id} email failed (invoice still created).`);
  return { ok: true, hostedInvoiceUrl: created.invoice.hosted_invoice_url! };
}

// Voids each open invoice covering a just-canceled booking (its own
// bookings.invoice_id, or a legacy invoices.booking_id link) — in Stripe,
// then locally (the invoice.voided webhook writes the same status, so the
// local write only closes the gap until it arrives). An invoice that still
// bills another confirmed booking is left open and reported instead, so
// call this only after every booking being canceled in the request has
// been flipped. Never throws: the cancellation has already committed, so
// failures come back as messages for the caller to report.
export async function voidOpenInvoicesForBooking(
  supabase: SupabaseClient,
  bookingId: string,
): Promise<string[]> {
  const errors: string[] = [];
  try {
    const { data: row, error: rowError } = await supabase
      .from("bookings")
      .select("invoice_id")
      .eq("id", bookingId)
      .maybeSingle();
    if (rowError) throw rowError;
    const ownId = (row?.invoice_id as string | null | undefined) ?? null;
    let query = supabase.from("invoices").select("id, stripe_invoice_id, payment_provider").eq("status", "open");
    query = ownId
      ? query.or(`id.eq.${ownId},booking_id.eq.${bookingId}`)
      : query.eq("booking_id", bookingId);
    const { data: open, error } = await query;
    if (error) throw error;
    for (const inv of open ?? []) {
      const { count, error: countError } = await supabase
        .from("bookings")
        .select("id", { count: "exact", head: true })
        .eq("invoice_id", inv.id)
        .eq("status", "confirmed");
      if (countError) {
        console.error(`Covered-bookings check failed for invoice ${inv.id}:`, countError);
        errors.push("Couldn't check whether the invoice covers other sessions; it was left open.");
        continue;
      }
      if ((count ?? 0) > 0) {
        errors.push(SHARED_INVOICE_KEPT_OPEN);
        continue;
      }
      if (inv.payment_provider === "direct") {
        const { count: paymentCount, error: paymentsError } = await supabase
          .from("invoice_payments")
          .select("id", { count: "exact", head: true })
          .eq("invoice_id", inv.id);
        if (paymentsError) {
          console.error(`Payments check failed for invoice ${inv.id}:`, paymentsError);
          errors.push("Couldn't check the invoice's payments; it was left open.");
          continue;
        }
        if ((paymentCount ?? 0) > 0) {
          errors.push(DIRECT_INVOICE_HAS_PAYMENTS);
          continue;
        }
        const { error: voidError } = await supabase
          .from("invoices")
          .update({ status: "void" })
          .eq("id", inv.id)
          .eq("status", "open");
        if (voidError) {
          console.error(`Direct invoice void failed for ${inv.id}:`, voidError);
          errors.push("Failed to void the invoice.");
        }
        continue;
      }
      try {
        await voidInvoice(inv.stripe_invoice_id);
      } catch (err) {
        console.error(`Stripe void failed for invoice ${inv.id} (booking ${bookingId}):`, err);
        errors.push(err instanceof Error ? err.message : "Failed to void invoice in Stripe.");
        continue;
      }
      const { error: updateError } = await supabase
        .from("invoices")
        .update({ status: "void" })
        .eq("id", inv.id)
        .eq("status", "open");
      if (updateError) {
        console.error(`Local invoice void failed for ${inv.id}:`, updateError);
        errors.push("Invoice voided in Stripe but failed to update locally.");
      }
    }
  } catch (err) {
    console.error(`Invoice lookup failed for canceled booking ${bookingId}:`, err);
    errors.push("Couldn't check for open invoices.");
  }
  return errors;
}
