import type { Metadata } from "next";
import { getSupabaseClient } from "@/lib/supabase";
import { getConfirmedBookingClients } from "@/lib/clientDirectory";
import AdminBookingForm from "./AdminBookingForm";
import { requireAdmin } from "@/lib/adminAccess";
import { EMPTY_PAYMENT_SETTINGS, paymentSetupOf } from "@/lib/paymentSettings";
import { getPaymentSettings } from "@/lib/paymentSettingsStore";
import { isUuid } from "@/lib/relations";

// robots noindex is inherited from app/admin/layout.tsx.
export function generateMetadata(): Metadata {
  return { title: "Admin — Book client" };
}

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

function first(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v) ?? "";
}

export default async function NewAdminBookingPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  // The admin layout swaps in the login gate, but Next still renders this
  // page into the RSC payload — so every page must check access itself.
  if (!(await requireAdmin())) return null;
  const sp = await searchParams;
  const supabase = getSupabaseClient();
  const { data: types, error } = await supabase
    .from("appointment_types")
    .select("id, name, duration_minutes, price_cents, active, booking_document, couples")
    .order("name");
  if (error) console.error("Supabase appointment types failed:", error);
  const clients = await getConfirmedBookingClients(supabase);
  let paymentSettings = EMPTY_PAYMENT_SETTINGS;
  try {
    paymentSettings = await getPaymentSettings(supabase);
  } catch (err) {
    console.error("payment settings load failed:", err);
  }

  // "Book" from Admin → Leads passes the lead's id (not their details) so
  // no personal data sits in the address bar or history.
  let lead: { name: string; email: string; phone?: string | null } | null = null;
  const leadId = first(sp.lead);
  // "Book again" passes one of the client's booking ids (?from=) instead
  // of their details, for the same reason.
  const fromId = first(sp.from);
  if (isUuid(fromId)) {
    const { data, error: fromError } = await supabase
      .from("bookings")
      .select("client_name, client_email, client_phone")
      .eq("id", fromId)
      .maybeSingle();
    if (fromError) console.error("Book-again lookup failed:", fromError);
    if (data) lead = { name: data.client_name, email: data.client_email ?? "", phone: data.client_phone };
  }
  if (isUuid(leadId)) {
    const { data, error: leadError } = await supabase
      .from("leads")
      .select("name, email")
      .eq("id", leadId)
      .maybeSingle();
    if (leadError) console.error("Lead lookup for booking failed:", leadError);
    lead = data ?? null;
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-6 py-16 sm:px-10">
      <div className="mb-10">
        <p className="mb-3 text-xs uppercase tracking-[0.3em] text-muted">Admin</p>
        <h1 className="font-serif text-3xl italic text-foreground sm:text-4xl">
          Book client
        </h1>
      </div>
      <AdminBookingForm
        key={JSON.stringify(sp)}
        types={types ?? []}
        clients={clients}
        paymentSetup={paymentSetupOf(paymentSettings)}
        initial={{
          date: first(sp.date),
          start: first(sp.start),
          type: first(sp.type),
          name: first(sp.name) || lead?.name || "",
          email: first(sp.email) || lead?.email || "",
          phone: first(sp.phone) || lead?.phone || "",
        }}
      />
    </div>
  );
}
