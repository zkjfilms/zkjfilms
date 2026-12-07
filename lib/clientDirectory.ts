import type { SupabaseClient } from "@supabase/supabase-js";

// Confirmed-bookings client list, deduped per client (newest booking
// wins) — same query shape /admin/clients runs for its own rollups, but
// that page needs every row (not deduped) plus fields this doesn't
// select, so it keeps its own separate query. Used by the gallery page's
// "Notify client" search and the admin Book client suggestions.
export type DirectoryClient = { name: string; email: string | null; phone: string | null };

// One client = one email. Admin-booked clients may have no email; those
// are told apart by name instead (case- and space-insensitive).
export function clientKey(name: string, email: string | null): string {
  const e = email?.trim().toLowerCase();
  if (e) return `email:${e}`;
  return `name:${name.trim().toLowerCase().replace(/\s+/g, " ")}`;
}

type DirectoryRow = { client_name: string; client_email: string | null; client_phone: string | null };

// Rows must already be newest first.
export function dedupeClients(rows: DirectoryRow[]): DirectoryClient[] {
  const byKey = new Map<string, DirectoryClient>();
  for (const row of rows) {
    const key = clientKey(row.client_name, row.client_email);
    if (!byKey.has(key)) {
      byKey.set(key, {
        name: row.client_name,
        email: row.client_email ?? null,
        phone: row.client_phone ?? null,
      });
    }
  }
  return Array.from(byKey.values());
}

export async function getConfirmedBookingClients(
  supabase: SupabaseClient,
): Promise<DirectoryClient[]> {
  const { data, error } = await supabase
    .from("bookings")
    .select("client_name, client_email, client_phone, start_time")
    .eq("status", "confirmed")
    .order("start_time", { ascending: false });

  if (error) {
    console.error("Confirmed-bookings client lookup failed:", error);
    return [];
  }
  return dedupeClients(data ?? []);
}
