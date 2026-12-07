import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSupabaseClient } from "@/lib/supabase";
import { SITE_URL } from "@/lib/seo";
import { coveringInvoice, INVOICE_COVERAGE_SELECT, paymentStatus } from "@/lib/adminBooking";
import BookingDetail from "./BookingDetail";
import { requireAdmin } from "@/lib/adminAccess";

// robots noindex is inherited from app/admin/layout.tsx.
export function generateMetadata(): Metadata {
  return { title: "Admin — Booking" };
}

export default async function AdminBookingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  // The admin layout swaps in the login gate, but Next still renders this
  // page into the RSC payload — so every page must check access itself.
  if (!(await requireAdmin())) return null;
  const { id } = await params;
  const supabase = getSupabaseClient();

  const { data: row, error } = await supabase
    .from("bookings")
    .select(
      `*, appointment_types(id, name, duration_minutes, price_cents), ${INVOICE_COVERAGE_SELECT}`,
    )
    .eq("id", id)
    .maybeSingle();
  if (error) console.error("Supabase booking load failed:", error);
  if (!row) notFound();

  const [siblingsRes, typesRes] = await Promise.all([
    row.series_id
      ? supabase
          .from("bookings")
          .select("id, start_time, end_time, status")
          .eq("series_id", row.series_id)
          .order("start_time", { ascending: true })
      : Promise.resolve({ data: [], error: null }),
    supabase
      .from("appointment_types")
      .select("id, name, duration_minutes, price_cents, active")
      .order("name"),
  ]);
  if (siblingsRes.error) console.error("Supabase series load failed:", siblingsRes.error);
  if (typesRes.error) console.error("Supabase appointment types failed:", typesRes.error);

  const { appointment_types: type, invoice, linked_invoices, ...booking } = row;
  type InvoiceRow = {
    booking_id: string | null;
    status: string;
    hosted_invoice_url: string | null;
    created_at: string;
  };
  // Invoices linked to this booking (history list); coverage additionally
  // counts the invoice recorded on the booking itself (a series invoice is
  // linked only to its first booking but recorded on every session).
  const invoiceList = (linked_invoices ?? []) as InvoiceRow[];
  const covering = coveringInvoice(booking, invoice as InvoiceRow | null, invoiceList);

  return (
    <div className="mx-auto w-full max-w-3xl px-6 py-16 sm:px-10">
      <BookingDetail
        booking={booking}
        typeName={type?.name ?? "Unknown type"}
        typePriceCents={type?.price_cents ?? null}
        types={typesRes.data ?? []}
        siblings={siblingsRes.data ?? []}
        invoices={invoiceList}
        payment={paymentStatus(booking, covering)}
        manageUrl={`${SITE_URL}/manage/${booking.booking_token}`}
        stripeUrl={
          booking.payment_intent_id
            ? `https://dashboard.stripe.com/payments/${booking.payment_intent_id}`
            : null
        }
      />
    </div>
  );
}
