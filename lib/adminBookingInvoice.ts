import { getSupabaseClient } from "@/lib/supabase";
import { createInvoice } from "@/lib/invoices";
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
