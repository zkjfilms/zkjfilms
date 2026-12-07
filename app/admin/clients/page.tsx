import type { Metadata } from "next";
import { getSupabaseClient } from "@/lib/supabase";
import { buildClientRollups } from "@/lib/clientRollup";
import ClientDirectoryList from "./ClientDirectoryList";
import UpcomingSessions from "./UpcomingSessions";
import { requireAdmin } from "@/lib/adminAccess";

export function generateMetadata(): Metadata {
  return { title: "Admin — Clients" };
}

type BookingRow = {
  id: string;
  client_name: string;
  client_email: string | null;
  client_phone: string | null;
  start_time: string;
  end_time: string;
  amount_paid_cents: number | null;
  appointment_types: { name: string } | { name: string }[] | null;
};

function typeName(row: BookingRow): string {
  const rel = row.appointment_types;
  if (!rel) return "Appointment";
  return Array.isArray(rel) ? (rel[0]?.name ?? "Appointment") : rel.name;
}

export default async function AdminClientsPage() {
  // The admin layout swaps in the login gate, but Next still renders this
  // page into the RSC payload — so every page must check access itself.
  if (!(await requireAdmin())) return null;
  const supabase = getSupabaseClient();
  const { data: bookings, error } = await supabase
    .from("bookings")
    .select("id, client_name, client_email, client_phone, start_time, end_time, amount_paid_cents, appointment_types(name)")
    .eq("status", "confirmed")
    .order("start_time", { ascending: false });

  if (error) {
    console.error("bookings list for client directory failed:", error);
  }

  const now = new Date();
  const { clients, upcoming } = buildClientRollups(
    ((bookings ?? []) as BookingRow[]).map((row) => ({ ...row, typeName: typeName(row) })),
    now,
  );

  return (
    <div className="mx-auto w-full max-w-6xl px-6 py-16 sm:px-10">
      <div className="mb-10">
        <p className="mb-3 text-xs uppercase tracking-[0.3em] text-muted">Admin</p>
        <h1 className="font-serif text-3xl italic text-foreground sm:text-4xl">Clients</h1>
      </div>
      {!error && <UpcomingSessions sessions={upcoming} now={now} />}
      {clients.length === 0 ? (
        <p className="text-muted">{error ? "Couldn't load clients." : "No bookings yet."}</p>
      ) : (
        <ClientDirectoryList clients={clients} />
      )}
    </div>
  );
}
