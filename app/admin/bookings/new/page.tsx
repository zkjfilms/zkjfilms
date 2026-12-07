import type { Metadata } from "next";
import { getSupabaseClient } from "@/lib/supabase";
import { getConfirmedBookingClients } from "@/lib/clientDirectory";
import AdminBookingForm from "./AdminBookingForm";
import { requireAdmin } from "@/lib/adminAccess";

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
    .select("id, name, duration_minutes, price_cents, active, booking_document")
    .order("name");
  if (error) console.error("Supabase appointment types failed:", error);
  const clients = await getConfirmedBookingClients(supabase);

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
        initial={{
          date: first(sp.date),
          start: first(sp.start),
          type: first(sp.type),
          name: first(sp.name),
          email: first(sp.email),
          phone: first(sp.phone),
        }}
      />
    </div>
  );
}
