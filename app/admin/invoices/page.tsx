import type { Metadata } from "next";
import { getSupabaseClient } from "@/lib/supabase";
import InvoiceList from "./InvoiceList";
import { requireAdmin } from "@/lib/adminAccess";
import { getPaymentSettings } from "@/lib/paymentSettingsStore";
import { EMPTY_PAYMENT_SETTINGS, paymentSetupOf } from "@/lib/paymentSettings";
import { businessToday } from "@/lib/directInvoiceStore";

export function generateMetadata(): Metadata {
  return { title: "Admin — Invoices" };
}

export default async function InvoicesPage() {
  // The admin layout swaps in the login gate, but Next still renders this
  // page into the RSC payload — so every page must check access itself.
  if (!(await requireAdmin())) return null;
  const supabase = getSupabaseClient();
  const [
    { data: invoices, error: invoicesError },
    { data: appointmentTypes, error: appointmentTypesError },
    { data: bookings, error: bookingsError },
  ] = await Promise.all([
    supabase
      .from("invoices")
      .select("*, invoice_line_items(*), invoice_payments(*), invoice_payment_reports(*), invoice_reminders(*)")
      .order("created_at", { ascending: false }),
    supabase.from("appointment_types").select("*").order("sort_order", { ascending: true }),
    supabase
      .from("bookings")
      .select("id, client_name, client_email, client_phone, start_time, end_time, status")
      .eq("status", "confirmed")
      .order("start_time", { ascending: false })
      .limit(200),
  ]);

  if (invoicesError) {
    console.error("invoices list failed:", invoicesError);
  }
  if (appointmentTypesError) {
    console.error("appointment_types list failed:", appointmentTypesError);
  }
  if (bookingsError) {
    console.error("bookings list failed:", bookingsError);
  }

  // Only the derived PaymentSetup goes to the client, never the numbers.
  let settings = EMPTY_PAYMENT_SETTINGS;
  try {
    settings = await getPaymentSettings(supabase);
  } catch (err) {
    console.error("payment settings load failed:", err);
  }
  const today = businessToday();

  return (
    <div className="mx-auto w-full max-w-4xl px-6 py-16 sm:px-10">
      <div className="mb-10">
        <p className="mb-3 text-xs uppercase tracking-[0.3em] text-muted">Admin</p>
        <h1 className="font-serif text-4xl italic text-foreground">Invoices</h1>
      </div>
      <InvoiceList
        initialInvoices={invoices ?? []}
        appointmentTypes={appointmentTypes ?? []}
        bookings={bookings ?? []}
        paymentSetup={paymentSetupOf(settings)}
        today={today}
      />
      <form
        action="/api/admin/invoices/payments-export"
        method="get"
        className="mt-16 flex flex-wrap items-end gap-6 border-t border-border pt-8 text-sm"
      >
        <div>
          <label htmlFor="export-from" className="block text-xs uppercase tracking-[0.15em] text-muted">From</label>
          <input id="export-from" name="from" type="date" defaultValue={`${today.slice(0, 4)}-01-01`}
            className="mt-2 border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent" />
        </div>
        <div>
          <label htmlFor="export-to" className="block text-xs uppercase tracking-[0.15em] text-muted">To</label>
          <input id="export-to" name="to" type="date" defaultValue={today}
            className="mt-2 border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent" />
        </div>
        <button
          type="submit"
          className="border border-foreground px-6 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background"
        >
          Export payments (CSV)
        </button>
        <p className="w-full text-xs text-muted">
          Direct-invoice payments only. Stripe payments are in Stripe&apos;s own reports.
        </p>
      </form>
    </div>
  );
}
