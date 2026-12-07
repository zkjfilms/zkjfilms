import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseClient } from "@/lib/supabase";
import { createInvoice, voidInvoice } from "@/lib/invoices";
import { sendInvoiceEmail, sendInvoiceSentNotification } from "@/lib/email";
import { formatTimeRange } from "@/lib/format";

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
}): Promise<{ ok: true; hostedInvoiceUrl: string } | { ok: false; error: string }> {
  try {
    if (p.bookings.length === 0) return { ok: false, error: "No bookings to invoice." };
    const lineItems = p.bookings.map((b) => ({
      description: `${formatTimeRange(b.start_time, b.end_time)} — ${b.typeName}`,
      amountCents: p.amountCentsEach,
    }));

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

    const { error: lineItemsError } = await supabase.from("invoice_line_items").insert(
      lineItems.map((item, index) => ({
        invoice_id: invoice.id,
        description: item.description.trim(),
        amount_cents: item.amountCents,
        sort_order: index,
      })),
    );
    if (lineItemsError) console.error("invoice_line_items insert failed:", lineItemsError);

    const emailResult = await sendInvoiceEmail({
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
    });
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

// Voids every open invoice linked to a just-canceled booking (in Stripe,
// then locally — the invoice.voided webhook writes the same status, so the
// local write only closes the gap until it arrives). Never throws: the
// cancellation has already committed, so failures come back as messages
// for the caller to report.
export async function voidOpenInvoicesForBooking(
  supabase: SupabaseClient,
  bookingId: string,
): Promise<string[]> {
  const errors: string[] = [];
  try {
    const { data: open, error } = await supabase
      .from("invoices")
      .select("id, stripe_invoice_id")
      .eq("booking_id", bookingId)
      .eq("status", "open");
    if (error) throw error;
    for (const inv of open ?? []) {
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
