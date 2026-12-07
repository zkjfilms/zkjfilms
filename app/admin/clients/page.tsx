import type { Metadata } from "next";
import { getSupabaseClient } from "@/lib/supabase";
import { clientKey } from "@/lib/clientDirectory";
import ClientDirectoryList, { type ClientBookingRow } from "./ClientDirectoryList";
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
    .select("id, client_name, client_email, client_phone, start_time, amount_paid_cents, appointment_types(name)")
    .eq("status", "confirmed")
    .order("start_time", { ascending: false });

  if (error) {
    console.error("bookings list for client directory failed:", error);
  }

  const clientsByKey = new Map<string, ClientBookingRow>();
  for (const row of (bookings ?? []) as BookingRow[]) {
    const booking = {
      id: row.id,
      typeName: typeName(row),
      startTime: row.start_time,
      amountPaidCents: row.amount_paid_cents,
    };
    const key = clientKey(row.client_name, row.client_email);
    const existing = clientsByKey.get(key);
    if (!existing) {
      clientsByKey.set(key, {
        key,
        email: row.client_email,
        name: row.client_name,
        phone: row.client_phone,
        bookingCount: 1,
        firstBooking: row.start_time,
        lastBooking: row.start_time,
        totalPaidCents: row.amount_paid_cents ?? 0,
        bookings: [booking],
      });
      continue;
    }
    existing.bookingCount += 1;
    existing.totalPaidCents += row.amount_paid_cents ?? 0;
    existing.bookings.push(booking);
    // Rows are already ordered newest-first, so the first time we see a
    // given client is their most recent booking — keep that name/phone.
    if (row.start_time < existing.firstBooking) {
      existing.firstBooking = row.start_time;
    }
  }
  const clients = Array.from(clientsByKey.values()).sort(
    (a, b) => new Date(b.lastBooking).getTime() - new Date(a.lastBooking).getTime(),
  );

  return (
    <div className="mx-auto w-full max-w-6xl px-6 py-16 sm:px-10">
      <div className="mb-10">
        <p className="mb-3 text-xs uppercase tracking-[0.3em] text-muted">Admin</p>
        <h1 className="font-serif text-3xl italic text-foreground sm:text-4xl">Clients</h1>
      </div>
      {clients.length === 0 ? (
        <p className="text-muted">{error ? "Couldn't load clients." : "No completed bookings yet."}</p>
      ) : (
        <ClientDirectoryList clients={clients} />
      )}
    </div>
  );
}
