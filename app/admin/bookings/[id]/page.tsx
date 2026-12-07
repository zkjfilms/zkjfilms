import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSupabaseClient } from "@/lib/supabase";
import { SITE_URL } from "@/lib/seo";
import { paymentStatus } from "@/lib/adminBooking";
import { findSeriesInvoice, type CoveringInvoice } from "@/lib/adminBookingQuery";
import BookingDetail from "./BookingDetail";

// robots noindex is inherited from app/admin/layout.tsx.
export function generateMetadata(): Metadata {
  return { title: "Admin — Booking" };
}

export default async function AdminBookingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = getSupabaseClient();

  const { data: row, error } = await supabase
    .from("bookings")
    .select(
      "*, appointment_types(id, name, duration_minutes, price_cents), invoices(status, hosted_invoice_url, created_at)",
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

  // A series is billed on one invoice linked to its first booking, so a
  // later booking's own invoice list is empty — look across the series.
  let seriesInvoice: CoveringInvoice | null = null;
  try {
    const covering = await findSeriesInvoice(supabase, row);
    if (covering?.viaSeries) seriesInvoice = covering;
  } catch (err) {
    console.error("Supabase series invoice lookup failed:", err);
  }

  const { appointment_types: type, invoices, ...booking } = row;
  const invoiceList = (invoices ?? []) as {
    status: string;
    hosted_invoice_url: string | null;
    created_at: string;
  }[];

  return (
    <div className="mx-auto w-full max-w-3xl px-6 py-16 sm:px-10">
      <BookingDetail
        booking={booking}
        typeName={type?.name ?? "Unknown type"}
        typePriceCents={type?.price_cents ?? null}
        types={typesRes.data ?? []}
        siblings={siblingsRes.data ?? []}
        invoices={invoiceList}
        payment={paymentStatus(booking, invoiceList, seriesInvoice)}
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
