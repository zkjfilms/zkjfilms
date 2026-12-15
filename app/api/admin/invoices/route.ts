import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { createInvoice } from "@/lib/invoices";
import { sendInvoiceEmail, sendInvoiceSentNotification } from "@/lib/email";
import { STUDIO_ADDRESS } from "@/lib/seo";
import { parseCreatePayload, prepareLineItems } from "@/lib/invoicePayload";
import { DEFAULT_DUE_DAYS, addDaysToDate, parseDirectOptions } from "@/lib/directInvoices";
import { configuredMethods, type PaymentSettings } from "@/lib/paymentSettings";
import { getPaymentSettings } from "@/lib/paymentSettingsStore";
import { businessToday, createDirectInvoice, sendDirectInvoiceEmails } from "@/lib/directInvoiceStore";
import { withEmailRefs } from "@/lib/emailLog";

export async function GET() {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from("invoices")
    .select("*, invoice_line_items(*)")
    .order("created_at", { ascending: false });

  if (error) {
    console.error("invoices list failed:", error);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
  return Response.json({ invoices: data });
}

export async function POST(request: Request) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  const payload = parseCreatePayload(await request.json().catch(() => null));
  if (!payload) {
    return Response.json({ error: "Invalid invoice." }, { status: 400 });
  }

  const supabase = getSupabaseClient();

  const prepared = await prepareLineItems(supabase, payload);
  if (!prepared.ok) return Response.json({ error: prepared.error }, { status: prepared.status });
  const { lineItems, lineBookings } = prepared;

  if (payload.provider === "direct") {
    let settings: PaymentSettings;
    try {
      settings = await getPaymentSettings(supabase);
    } catch (err) {
      console.error("payment settings load failed:", err);
      return Response.json({ error: "Something went wrong." }, { status: 500 });
    }
    const totalCents = lineItems.reduce((sum, i) => sum + i.amountCents, 0);
    const options = parseDirectOptions(payload.direct, totalCents, configuredMethods(settings));
    if ("error" in options) return Response.json({ error: options.error }, { status: 400 });
    const createdDirect = await createDirectInvoice(supabase, {
      clientName: payload.clientName,
      clientEmail: payload.clientEmail,
      clientPhone: payload.clientPhone,
      bookingId: payload.bookingId,
      lineItems,
      sourceLines: payload.lineItems,
      lineBookings,
      bookingNotes: payload.bookingNotes,
      location: lineBookings.length > 0 ? (payload.location ?? STUDIO_ADDRESS) : null,
      dueDate: payload.dueDate ?? addDaysToDate(businessToday(), DEFAULT_DUE_DAYS),
      ...options,
    });
    if (!createdDirect.ok) return Response.json({ error: createdDirect.error }, { status: 500 });
    const sent = await sendDirectInvoiceEmails(createdDirect.invoice, settings, { updated: false });
    return Response.json({ invoice: createdDirect.invoice, emailFailed: !sent.clientOk }, { status: 201 });
  }

  let created: Awaited<ReturnType<typeof createInvoice>>;
  try {
    created = await createInvoice({
      clientName: payload.clientName,
      clientEmail: payload.clientEmail,
      bookingId: payload.bookingId,
      lineItems,
      dueDate: payload.dueDate,
      clientPhone: payload.clientPhone,
      billingAddress: payload.billingAddress,
      lineBookings,
      bookingNotes: payload.bookingNotes,
      // Only meaningful when something gets booked; defaults to the studio.
      location: lineBookings.length > 0 ? (payload.location ?? STUDIO_ADDRESS) : null,
    });
  } catch (err) {
    console.error("Stripe invoice creation failed:", err);
    return Response.json({ error: "Failed to create invoice in Stripe." }, { status: 502 });
  }

  const { data: invoice, error: insertError } = await supabase
    .from("invoices")
    .insert({
      client_name: payload.clientName,
      client_email: payload.clientEmail,
      booking_id: payload.bookingId,
      stripe_invoice_id: created.stripeInvoiceId,
      stripe_customer_id: created.stripeCustomerId,
      status: "open" as const,
      due_date: payload.dueDate,
      hosted_invoice_url: created.hostedInvoiceUrl,
    })
    .select()
    .single();

  if (insertError) {
    console.error("invoices insert failed (Stripe invoice already created):", insertError);
    return Response.json({ error: "Invoice created in Stripe but failed to save locally." }, { status: 500 });
  }

  const { error: lineItemsError } = await supabase.from("invoice_line_items").insert(
    lineItems.map((item, index) => ({
      invoice_id: invoice.id,
      description: item.description.trim(),
      amount_cents: item.amountCents,
      sort_order: index,
    })),
  );
  if (lineItemsError) {
    console.error("invoice_line_items insert failed:", lineItemsError);
  }

  const emailResult = await withEmailRefs({ invoiceId: invoice.id }, () =>
      sendInvoiceEmail({
    clientName: payload.clientName,
    clientEmail: payload.clientEmail,
    hostedInvoiceUrl: created.hostedInvoiceUrl,
    details: {
      invoiceNumber: created.invoiceNumber,
      items: lineItems,
      totalCents: lineItems.reduce((sum, item) => sum + item.amountCents, 0),
      dueDate: created.dueDateIso,
      location: lineBookings.length > 0 ? (payload.location ?? STUDIO_ADDRESS) : null,
    },
  }),
    );
  if (!emailResult.ok) {
    console.error("Invoice email failed (invoice still created):", emailResult.error);
  }

  const notifyResult = await sendInvoiceSentNotification({
    clientName: payload.clientName,
    clientEmail: payload.clientEmail,
    hostedInvoiceUrl: created.hostedInvoiceUrl,
    clientEmailFailed: !emailResult.ok,
  });
  if (!notifyResult.ok) {
    console.error("Invoice-sent admin notification failed:", notifyResult.error);
  }

  return Response.json({ invoice }, { status: 201 });
}
