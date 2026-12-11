import type { Metadata } from "next";
import Link from "next/link";
import { getSupabaseClient } from "@/lib/supabase";
import { requireAdmin } from "@/lib/adminAccess";
import { ilikeExact } from "@/lib/documents/delivery";
import { formatBusinessDate, formatCents, formatTimeRange } from "@/lib/format";
import { LEAD_STATUS_LABELS, type LeadStatus } from "@/lib/leads";
import { isUuid, oneRel } from "@/lib/relations";
import { directStatusLabel, sumCents, summarizeDirectInvoice } from "@/lib/directInvoices";
import { businessToday } from "@/lib/directInvoiceStore";

export function generateMetadata(): Metadata {
  return { title: "Admin — Client" };
}

// One client's whole history. Addressed by any of their booking ids (not
// their email) so no personal details sit in the URL. A client is everyone
// sharing that booking's email — or, for admin bookings with no email, the
// same name.

type TypeRel = { name: string };
type BookingRow = {
  id: string;
  client_name: string;
  client_email: string | null;
  client_phone: string | null;
  start_time: string;
  end_time: string;
  status: string;
  amount_paid_cents: number | null;
  appointment_types: TypeRel | TypeRel[] | null;
};

function typeName(b: BookingRow): string {
  return oneRel(b.appointment_types)?.name ?? "Session";
}

function nowMs(): number {
  return Date.now();
}

const H2 = "mb-3 text-xs uppercase tracking-[0.3em] text-muted";
const ROW = "flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-border/60 py-2 text-sm";

export default async function ClientProfilePage({ params }: { params: Promise<{ bookingId: string }> }) {
  if (!(await requireAdmin())) return null;
  const { bookingId } = await params;
  const today = businessToday();
  const supabase = getSupabaseClient();
  const columns =
    "id, client_name, client_email, client_phone, start_time, end_time, status, amount_paid_cents, appointment_types(name)";

  const notFound = (
    <div className="mx-auto w-full max-w-4xl px-6 py-16 sm:px-10">
      <p className="text-muted">Client not found.</p>
      <Link href="/admin/clients" className="mt-4 inline-block text-sm text-accent hover:underline">
        ← All clients
      </Link>
    </div>
  );
  if (!isUuid(bookingId)) return notFound;

  const { data: anchor, error: anchorError } = await supabase
    .from("bookings")
    .select(columns)
    .eq("id", bookingId)
    .maybeSingle();
  if (anchorError) console.error("Client profile anchor failed:", anchorError);
  if (!anchor) return notFound;

  const email = anchor.client_email?.trim() || null;
  // Characters PostgREST's or() syntax treats as separators can't go inside
  // it unquoted; such (rare) emails match by booking id only there.
  const orEmail = email && !/[,()"\\]/.test(email) ? email : null;
  const bookingsQuery = supabase.from("bookings").select(columns).order("start_time", { ascending: false });
  const { data: bookingData, error: bookingsError } = email
    ? await bookingsQuery.ilike("client_email", ilikeExact(email))
    : await bookingsQuery
        .or("client_email.is.null,client_email.eq.")
        .ilike("client_name", ilikeExact(anchor.client_name));
  if (bookingsError) console.error("Client profile bookings failed:", bookingsError);
  const bookings = ((bookingData ?? [anchor]) as BookingRow[]).filter((b) => b.status !== "pending");
  const bookingIds = bookings.map((b) => b.id);

  const [leadsRes, docsRes, invoicesRes, galleriesRes] = await Promise.all([
    email
      ? supabase
          .from("leads")
          .select("id, session_type, status, message, created_at")
          .ilike("email", ilikeExact(email))
          .order("created_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    supabase
      .from("contracts")
      .select("id, template_type, signed, signed_at, voided_at, booking_id, created_at, client_email")
      .or(
        [
          ...(orEmail ? [`client_email.ilike.${ilikeExact(orEmail)}`] : []),
          ...(bookingIds.length ? [`booking_id.in.(${bookingIds.join(",")})`] : []),
        ].join(",") || "id.is.null",
      )
      .order("created_at", { ascending: false }),
    email
      ? supabase
          .from("invoices")
          .select("id, status, due_date, hosted_invoice_url, created_at, payment_provider, invoice_number, invoice_line_items(amount_cents), invoice_payments(amount_cents)")
          .ilike("client_email", ilikeExact(email))
          .order("created_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
    supabase
      .from("galleries")
      .select("slug, title, expires_at, archived_at, created_at")
      .or(
        [
          ...(orEmail ? [`client_email.ilike.${ilikeExact(orEmail)}`] : []),
          ...(bookingIds.length ? [`booking_id.in.(${bookingIds.join(",")})`] : []),
        ].join(",") || "slug.is.null",
      )
      .order("created_at", { ascending: false }),
  ]);
  for (const [label, res] of [
    ["leads", leadsRes],
    ["documents", docsRes],
    ["invoices", invoicesRes],
    ["galleries", galleriesRes],
  ] as const) {
    if (res.error) console.error(`Client profile ${label} failed:`, res.error);
  }

  const now = nowMs();
  const confirmed = bookings.filter((b) => b.status === "confirmed");
  const upcoming = confirmed.filter((b) => new Date(b.end_time).getTime() > now).reverse();
  const past = bookings.filter((b) => !upcoming.includes(b));
  const totalPaid = confirmed.reduce((s, b) => s + (b.amount_paid_cents ?? 0), 0);
  const latest = bookings[0] ?? anchor;
  const phone = bookings.find((b) => b.client_phone)?.client_phone ?? null;


  return (
    <div className="mx-auto w-full max-w-4xl px-6 py-12 sm:px-10">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-serif text-3xl italic text-foreground sm:text-4xl">{latest.client_name}</h1>
          <p className="mt-2 space-x-4 text-sm text-muted">
            {email ? (
              <a href={`mailto:${email}`} className="hover:text-foreground hover:underline">{email}</a>
            ) : (
              <span>No email</span>
            )}
            {phone && (
              <a href={`tel:${phone}`} className="hover:text-foreground hover:underline">{phone}</a>
            )}
          </p>
          <p className="mt-1 text-xs text-muted">
            {confirmed.length} session{confirmed.length === 1 ? "" : "s"} · {formatCents(totalPaid)} paid online
          </p>
        </div>
        <Link
          href={`/admin/bookings/new?from=${latest.id}`}
          className="border border-foreground px-5 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background"
        >
          Book again
        </Link>
      </div>

      <div className="space-y-10">
        <section>
          <h2 className={H2}>Upcoming</h2>
          {upcoming.length === 0 ? (
            <p className="text-sm text-muted">Nothing booked.</p>
          ) : (
            upcoming.map((b) => (
              <Link key={b.id} href={`/admin/bookings/${b.id}`} className={`${ROW} hover:text-accent`}>
                <span className="text-foreground">{formatTimeRange(b.start_time, b.end_time)}</span>
                <span className="text-muted">{typeName(b)}</span>
              </Link>
            ))
          )}
        </section>

        <section>
          <h2 className={H2}>Past &amp; canceled</h2>
          {past.length === 0 ? (
            <p className="text-sm text-muted">None.</p>
          ) : (
            past.map((b) => (
              <Link key={b.id} href={`/admin/bookings/${b.id}`} className={`${ROW} hover:text-accent`}>
                <span className="text-foreground">
                  {formatBusinessDate(b.start_time)} · {typeName(b)}
                </span>
                <span className="text-xs text-muted">
                  {b.status === "canceled" ? "Canceled" : b.amount_paid_cents ? formatCents(b.amount_paid_cents) : ""}
                </span>
              </Link>
            ))
          )}
        </section>

        <section>
          <h2 className={H2}>Galleries</h2>
          {(galleriesRes.data ?? []).length === 0 ? (
            <p className="text-sm text-muted">
              None.{" "}
              {upcoming[0] || past[0] ? (
                <Link href={`/admin/galleries/new?booking=${(past[0] ?? upcoming[0]).id}`} className="text-accent hover:underline">
                  Create one
                </Link>
              ) : null}
            </p>
          ) : (
            (galleriesRes.data ?? []).map((g) => (
              <Link key={g.slug} href={`/admin/galleries/${g.slug}`} className={`${ROW} hover:text-accent`}>
                <span className="text-foreground">{g.title}</span>
                <span className="text-xs text-muted">
                  {g.archived_at ? "Archived" : g.expires_at ? `Expires ${formatBusinessDate(g.expires_at)}` : "No expiry"}
                </span>
              </Link>
            ))
          )}
        </section>

        <section>
          <h2 className={H2}>Documents</h2>
          {(docsRes.data ?? []).length === 0 ? (
            <p className="text-sm text-muted">None.</p>
          ) : (
            (docsRes.data ?? []).map((d) => (
              <div key={d.id} className={ROW}>
                <span className="text-foreground">
                  {d.template_type.replace(/_/g, " ")} · {formatBusinessDate(d.created_at)}
                </span>
                <span className="text-xs text-muted">
                  {d.voided_at ? "Voided" : d.signed ? `Signed ${d.signed_at ? formatBusinessDate(d.signed_at) : ""}` : (
                    <span className="text-red-700">Unsigned</span>
                  )}
                </span>
              </div>
            ))
          )}
          <Link href="/admin/contracts" className="mt-2 inline-block text-xs text-accent hover:underline">All contracts →</Link>
        </section>

        <section>
          <h2 className={H2}>Invoices</h2>
          {(invoicesRes.data ?? []).length === 0 ? (
            <p className="text-sm text-muted">None.</p>
          ) : (
            (invoicesRes.data ?? []).map((inv) => {
              const total = sumCents(inv.invoice_line_items as { amount_cents: number }[] | null);
              const direct = inv.payment_provider === "direct";
              const summary = direct
                ? summarizeDirectInvoice({
                    status: inv.status,
                    totalCents: total,
                    paidCents: sumCents(inv.invoice_payments as { amount_cents: number }[] | null),
                    dueDate: inv.due_date,
                    today,
                  })
                : null;
              return (
                <div key={inv.id} className={ROW}>
                  <span className="text-foreground">
                    {formatCents(total)} · {formatBusinessDate(inv.created_at)}
                    <span className="ml-2 text-xs text-muted">
                      {direct ? `Direct${inv.invoice_number ? ` ${inv.invoice_number}` : ""}` : "Stripe"}
                    </span>
                  </span>
                  <span className={`text-xs ${summary ? "" : "capitalize"} ${summary?.overdue ? "text-red-700" : "text-muted"}`}>
                    {summary ? directStatusLabel(summary) : inv.status}
                    {summary && summary.status === "partial" && ` · paid ${formatCents(summary.paidCents)}`}
                    {inv.hosted_invoice_url && (
                      <a href={inv.hosted_invoice_url} target="_blank" rel="noopener noreferrer" className="ml-3 text-accent hover:underline">
                        View
                      </a>
                    )}
                  </span>
                </div>
              );
            })
          )}
        </section>

        <section>
          <h2 className={H2}>Inquiries</h2>
          {(leadsRes.data ?? []).length === 0 ? (
            <p className="text-sm text-muted">None.</p>
          ) : (
            (leadsRes.data ?? []).map((l) => (
              <div key={l.id} className="border-b border-border/60 py-2 text-sm">
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="text-foreground">
                    {l.session_type} · {formatBusinessDate(l.created_at)}
                  </span>
                  <span className="text-xs text-muted">{LEAD_STATUS_LABELS[l.status as LeadStatus] ?? l.status}</span>
                </div>
                {l.message && <p className="mt-1 text-xs text-muted">{l.message}</p>}
              </div>
            ))
          )}
        </section>
      </div>
    </div>
  );
}
