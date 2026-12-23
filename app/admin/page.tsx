import type { Metadata } from "next";
import Link from "next/link";
import { getSupabaseClient } from "@/lib/supabase";
import { requireAdmin } from "@/lib/adminAccess";
import { formatBusinessDateTime, formatCents } from "@/lib/format";
import { businessDayUtcBounds, utcIsoToBusinessDate, BUSINESS_TIME_ZONE } from "@/lib/scheduling";
import { oneRel } from "@/lib/relations";
import { invoiceBalanceCents, overdueDirectInvoices } from "@/lib/directInvoices";
import { loadAttention } from "@/lib/admin/attention";
import { progressLabel, releaseProgress, type ReleaseProgress } from "@/lib/releaseProgress";
import ActionButton from "./ActionButton";

export function generateMetadata(): Metadata {
  return { title: "Admin — Today" };
}

type TypeRel = { name: string; booking_document: string | null; couples?: boolean | null };
type SessionRow = {
  id: string;
  client_name: string;
  start_time: string;
  end_time: string;
  series_id: string | null;
  appointment_types: TypeRel | TypeRel[] | null;
};

function rel(row: SessionRow): TypeRel | null {
  return oneRel(row.appointment_types);
}

// Date.now() stays in plain helpers, not the component body (purity rule).
function windowBounds() {
  const now = new Date();
  const today = utcIsoToBusinessDate(now.toISOString());
  const { startUtc } = businessDayUtcBounds(today);
  const in7 = new Date(now.getTime() + 7 * 86400000).toISOString();
  const in14 = new Date(now.getTime() + 14 * 86400000).toISOString();
  const in24h = new Date(now.getTime() + 86400000).toISOString();
  return { nowIso: now.toISOString(), today, startOfTodayUtc: startUtc, in7, in14, in24h };
}

function timeOnly(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", {
    timeZone: BUSINESS_TIME_ZONE,
    hour: "numeric",
    minute: "2-digit",
  });
}

function dayHeading(iso: string, today: string): string {
  const day = utcIsoToBusinessDate(iso);
  if (day === today) return "Today";
  return new Date(iso).toLocaleDateString("en-US", {
    timeZone: BUSINESS_TIME_ZONE,
    weekday: "long",
    month: "short",
    day: "numeric",
  });
}

const CARD = "border border-border p-5";
const QUICK =
  "border border-border px-4 py-2 text-xs uppercase tracking-[0.15em] text-foreground transition-colors hover:border-accent hover:text-accent";

export default async function AdminTodayPage() {
  if (!(await requireAdmin())) return null;
  const supabase = getSupabaseClient();
  const { nowIso, today, startOfTodayUtc, in7, in14, in24h } = windowBounds();

  const [sessionsRes, leadsRes, invoicesRes, galleriesRes] = await Promise.all([
    supabase
      .from("bookings")
      .select("id, client_name, start_time, end_time, series_id, appointment_types(name, booking_document, couples)")
      .eq("status", "confirmed")
      .gte("start_time", startOfTodayUtc)
      .lt("start_time", in14)
      .order("start_time", { ascending: true }),
    supabase
      .from("leads")
      .select("id, name, session_type, created_at", { count: "exact" })
      .eq("status", "new")
      .order("created_at", { ascending: false })
      .limit(5),
    supabase
      .from("invoices")
      .select("id, due_date, payment_provider, invoice_number, client_name, invoice_line_items(amount_cents), invoice_payments(amount_cents)")
      .eq("status", "open"),
    supabase
      .from("galleries")
      .select("slug, title, expires_at")
      .is("archived_at", null)
      .gte("expires_at", nowIso)
      .lt("expires_at", in14)
      .order("expires_at", { ascending: true }),
  ]);
  for (const [label, res] of [
    ["sessions", sessionsRes],
    ["leads", leadsRes],
    ["invoices", invoicesRes],
    ["galleries", galleriesRes],
  ] as const) {
    if (res.error) console.error(`Today page: ${label} failed:`, res.error);
  }

  const sessions = (sessionsRes.data ?? []) as SessionRow[];
  const upcomingWeek = sessions.filter((s) => s.start_time < in7);

  // Unsigned releases for sessions in the next 14 days.
  const needsDoc = sessions.filter((s) => rel(s)?.booking_document);
  const unsigned: SessionRow[] = [];
  const progressById = new Map<string, ReleaseProgress>();
  if (needsDoc.length > 0) {
    const ids = needsDoc.map((s) => s.id);
    const seriesIds = [...new Set(needsDoc.map((s) => s.series_id).filter((x): x is string => !!x))];
    const filter = [`booking_id.in.(${ids.join(",")})`, ...(seriesIds.length ? [`series_id.in.(${seriesIds.join(",")})`] : [])].join(",");
    const { data: docs, error } = await supabase
      .from("contracts")
      .select("booking_id, series_id, signed, signer_role, voided_at")
      .is("voided_at", null)
      .or(filter);
    if (error) console.error("Today page: releases failed:", error);
    else {
      // Every signer counts: the client, any partner, and on a couples type
      // a partner who hasn't been added yet.
      for (const s of needsDoc) {
        const mine = (docs ?? []).filter(
          (d) => d.booking_id === s.id || (s.series_id !== null && d.series_id === s.series_id),
        );
        const p = releaseProgress(mine, { couples: !!rel(s)?.couples });
        if (!p.complete) {
          unsigned.push(s);
          progressById.set(s.id, p);
        }
      }
    }
  }
  const unsignedIds = new Set(unsigned.map((s) => s.id));
  // Sessions within 24 hours whose releases still aren't all signed.
  const urgentUnsigned = unsigned.filter((s) => s.start_time < in24h);

  const invoices = invoicesRes.data ?? [];
  const overdue = invoices.filter((i) => i.due_date && i.due_date < today);
  const openTotal = invoices.reduce((sum, i) => sum + invoiceBalanceCents(i), 0);
  const overdueDirect = overdueDirectInvoices(invoices, today);
  const newLeadCount = leadsRes.count ?? 0;
  const expiring = galleriesRes.data ?? [];
  const attention = await loadAttention();

  // Group the week's sessions by business day.
  const days: { heading: string; items: SessionRow[] }[] = [];
  for (const s of upcomingWeek) {
    const heading = dayHeading(s.start_time, today);
    const last = days[days.length - 1];
    if (last && last.heading === heading) last.items.push(s);
    else days.push({ heading, items: [s] });
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-6 py-12 sm:px-10">
      <div className="mb-8">
        <p className="mb-3 text-xs uppercase tracking-[0.3em] text-muted">Admin</p>
        <h1 className="font-serif text-3xl italic text-foreground sm:text-4xl">Today</h1>
      </div>

      <div className="mb-10 flex flex-wrap gap-3">
        <Link href="/admin/bookings/new" className={QUICK}>Book client</Link>
        <Link href="/admin/galleries/new" className={QUICK}>New gallery</Link>
        <Link href="/admin/availability" className={QUICK}>Availability</Link>
        <Link href="/admin/invoices" className={QUICK}>Invoices</Link>
      </div>

      <div className="grid gap-8 lg:grid-cols-[2fr_1fr]">
        <section>
          <h2 className="mb-4 text-xs uppercase tracking-[0.3em] text-muted">Next 7 days</h2>
          {sessionsRes.error ? (
            <p className="text-sm text-red-700">Couldn&apos;t load sessions.</p>
          ) : days.length === 0 ? (
            <p className="text-sm text-muted">No sessions in the next 7 days.</p>
          ) : (
            <div className="space-y-6">
              {days.map((day) => (
                <div key={day.heading}>
                  <p className="mb-2 text-sm text-foreground">{day.heading}</p>
                  <ul className="divide-y divide-border border border-border">
                    {day.items.map((s) => (
                      <li key={s.id}>
                        <Link
                          href={`/admin/bookings/${s.id}`}
                          className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-4 py-3 transition-colors hover:bg-foreground/5"
                        >
                          <span className="w-20 text-sm text-foreground">{timeOnly(s.start_time)}</span>
                          <span className="flex-1 text-sm text-foreground">{s.client_name}</span>
                          <span className="text-xs text-muted">{rel(s)?.name ?? "Session"}</span>
                          {unsignedIds.has(s.id) && (
                            <span className="text-[11px] uppercase tracking-[0.15em] text-red-700">
                              {(progressById.get(s.id)?.required ?? 1) > 1
                                ? `Releases ${progressLabel(progressById.get(s.id)!)}`
                                : "Release unsigned"}
                            </span>
                          )}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="space-y-4">
          <h2 className="text-xs uppercase tracking-[0.3em] text-muted">Needs attention</h2>

          {attention.jobIssues.length > 0 && (
            <div className={`${CARD} border-red-700`}>
              <p className="text-sm text-red-700">Automatic jobs</p>
              <ul className="mt-2 space-y-1 text-xs text-red-700">
                {attention.jobIssues.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            </div>
          )}

          {urgentUnsigned.length > 0 && (
            <div className={`${CARD} border-red-700`}>
              <p className="text-sm text-red-700">Sessions within 24 hours with unsigned releases</p>
              <ul className="mt-2 space-y-1 text-xs">
                {urgentUnsigned.map((s) => (
                  <li key={s.id}>
                    <Link href={`/admin/bookings/${s.id}`} className="text-red-700 hover:underline">
                      {s.client_name} · {formatBusinessDateTime(s.start_time)}
                      {progressById.get(s.id) ? ` · ${progressLabel(progressById.get(s.id)!)}` : ""}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {attention.failedRefunds.length > 0 && (
            <div className={`${CARD} border-red-700`}>
              <p className="text-sm text-red-700">Refunds that failed — issue them in Stripe</p>
              <ul className="mt-2 space-y-1 text-xs">
                {attention.failedRefunds.map((b) => (
                  <li key={b.id}>
                    <Link href={`/admin/bookings/${b.id}`} className="text-red-700 hover:underline">
                      {b.client_name}
                      {b.canceled_at ? ` · canceled ${formatBusinessDateTime(b.canceled_at)}` : ""}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {attention.failedEmails.length > 0 && (
            <div className={`${CARD} border-red-700`}>
              <p className="text-sm text-red-700">Emails that failed to send</p>
              <ul className="mt-2 space-y-2 text-xs">
                {attention.failedEmails.map((e) => (
                  <li key={e.id} className="space-y-0.5">
                    <p className="text-foreground">
                      {e.href ? (
                        <Link href={e.href} className="hover:underline">
                          {e.label}
                        </Link>
                      ) : (
                        e.label
                      )}
                      {e.to_email ? ` → ${e.to_email}` : ""} · {formatBusinessDateTime(e.created_at)}
                    </p>
                    {e.error && <p className="text-red-700">{e.error}</p>}
                    <ActionButton
                      endpoint={`/api/admin/email-log/${e.id}`}
                      method="PATCH"
                      label="Dismiss"
                      pendingLabel="…"
                      doneLabel="Dismissed."
                    />
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className={CARD}>
            <div className="flex items-baseline justify-between">
              <p className="text-sm text-foreground">New leads</p>
              <Link href="/admin/leads" className="text-xs text-accent hover:underline">
                {newLeadCount} →
              </Link>
            </div>
            {(leadsRes.data ?? []).length > 0 && (
              <ul className="mt-3 space-y-1 text-xs text-muted">
                {(leadsRes.data ?? []).map((l) => (
                  <li key={l.id} className="flex justify-between gap-3">
                    <span>{l.name} · {l.session_type}</span>
                    <Link href={`/admin/bookings/new?lead=${l.id}`} className="text-accent hover:underline">Book</Link>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className={CARD}>
            <p className="text-sm text-foreground">Unsigned releases (next 14 days)</p>
            {unsigned.length === 0 ? (
              <p className="mt-2 text-xs text-muted">All signed.</p>
            ) : (
              <ul className="mt-3 space-y-1 text-xs text-muted">
                {unsigned.map((s) => (
                  <li key={s.id}>
                    <Link href={`/admin/bookings/${s.id}`} className="hover:text-foreground hover:underline">
                      {s.client_name} · {formatBusinessDateTime(s.start_time)}
                      {(progressById.get(s.id)?.required ?? 1) > 1 ? ` · ${progressLabel(progressById.get(s.id)!)}` : ""}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className={CARD}>
            <div className="flex items-baseline justify-between">
              <p className="text-sm text-foreground">Open invoices</p>
              <Link href="/admin/invoices" className="text-xs text-accent hover:underline">
                {invoices.length} →
              </Link>
            </div>
            <p className="mt-2 text-xs text-muted">
              {formatCents(openTotal)} outstanding
              {overdue.length > 0 && <span className="text-red-700"> · {overdue.length} overdue</span>}
            </p>
            {overdueDirect.length > 0 && (
              <ul className="mt-3 space-y-1 text-xs text-muted">
                {overdueDirect.slice(0, 5).map((o) => (
                  <li key={o.id}>
                    <Link href="/admin/invoices" className="hover:text-foreground hover:underline">
                      {o.clientName} · {o.invoiceNumber} · {formatCents(o.balanceCents)} ·{" "}
                      <span className="text-red-700">
                        {o.daysOverdue} {o.daysOverdue === 1 ? "day" : "days"} overdue
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className={CARD}>
            <div className="flex items-baseline justify-between">
              <p className="text-sm text-foreground">Galleries expiring soon</p>
              <Link href="/admin/galleries?status=expiring" className="text-xs text-accent hover:underline">
                {expiring.length} →
              </Link>
            </div>
            {expiring.length > 0 && (
              <ul className="mt-3 space-y-1 text-xs text-muted">
                {expiring.map((g) => (
                  <li key={g.slug}>
                    <Link href={`/admin/galleries/${g.slug}`} className="hover:text-foreground hover:underline">
                      {g.title} · {formatBusinessDateTime(g.expires_at as string)}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
