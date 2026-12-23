import type { Metadata } from "next";
import { getSupabaseClient } from "@/lib/supabase";
import { buildClientRollups, isUpcoming } from "@/lib/clientRollup";
import ClientDirectoryList from "./ClientDirectoryList";
import UpcomingSessions from "./UpcomingSessions";
import { hasUnsignedDocument } from "@/lib/documents/schema";
import { requireAdmin } from "@/lib/adminAccess";
import { oneRel } from "@/lib/relations";

export function generateMetadata(): Metadata {
  return { title: "Admin — Clients" };
}

type TypeRel = { name: string; booking_document: string | null; couples?: boolean | null };

type BookingRow = {
  id: string;
  client_name: string;
  client_email: string | null;
  client_phone: string | null;
  start_time: string;
  end_time: string;
  amount_paid_cents: number | null;
  series_id: string | null;
  appointment_types: TypeRel | TypeRel[] | null;
};
type DocRow = {
  booking_id: string | null;
  series_id: string | null;
  signer_role: string;
  signed: boolean;
  voided_at: string | null;
};

function typeName(row: BookingRow): string {
  return typeRel(row)?.name ?? "Appointment";
}

function typeRel(row: BookingRow): TypeRel | null {
  return oneRel(row.appointment_types);
}

export default async function AdminClientsPage() {
  // The admin layout swaps in the login gate, but Next still renders this
  // page into the RSC payload — so every page must check access itself.
  if (!(await requireAdmin())) return null;
  const supabase = getSupabaseClient();
  const { data: bookings, error } = await supabase
    .from("bookings")
    .select("id, client_name, client_email, client_phone, start_time, end_time, amount_paid_cents, series_id, appointment_types(name, booking_document, couples)")
    .eq("status", "confirmed")
    .order("start_time", { ascending: false });

  if (error) {
    console.error("bookings list for client directory failed:", error);
  }

  const now = new Date();
  const rows = (bookings ?? []) as BookingRow[];

  // One query for every active (unvoided) document attached to a booking
  // that needs one, matched by booking id or series id.
  const docBookings = rows.filter((r) => typeRel(r)?.booking_document && isUpcoming(r.end_time, now));
  const bookingIds = docBookings.map((r) => r.id);
  const seriesIds = [...new Set(docBookings.map((r) => r.series_id).filter((s): s is string => !!s))];
  let docs: DocRow[] = [];
  let docsFailed = false;
  if (bookingIds.length > 0) {
    const filter = [`booking_id.in.(${bookingIds.join(",")})`, ...(seriesIds.length > 0 ? [`series_id.in.(${seriesIds.join(",")})`] : [])].join(",");
    const { data, error: docError } = await supabase
      .from("contracts")
      .select("booking_id, series_id, signer_role, signed, voided_at")
      .is("voided_at", null)
      .or(filter);
    if (docError) {
      console.error("documents for client rollup failed:", docError);
      docsFailed = true;
    }
    docs = (data ?? []) as DocRow[];
  }

  const { clients, upcoming } = buildClientRollups(
    rows.map((row) => {
      const needsDocument = !!typeRel(row)?.booking_document;
      const mine = needsDocument
        ? docs.filter((d) => d.booking_id === row.id || (row.series_id !== null && d.series_id === row.series_id))
        : [];
      const documentUnsigned =
        needsDocument &&
        !docsFailed &&
        (!mine.some((d) => d.signer_role === "primary") ||
          hasUnsignedDocument(mine) ||
          (!!typeRel(row)?.couples && !mine.some((d) => d.signer_role === "partner")));
      return { ...row, typeName: typeName(row), needsDocument, documentUnsigned };
    }),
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
