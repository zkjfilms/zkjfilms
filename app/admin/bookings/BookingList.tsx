"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { BUSINESS_TIME_ZONE } from "@/lib/scheduling";
import type { PaymentStatus } from "@/lib/adminBooking";
import { AdminBadge, PaymentBadge, RepeatsBadge } from "./PaymentBadge";

type Row = {
  id: string;
  client_name: string;
  client_email: string | null;
  start_time: string;
  end_time: string;
  status: string;
  source: string;
  series_id: string | null;
  typeName: string;
  payment: PaymentStatus;
  canceled_by: string | null;
  refund_status: string | null;
  refund_amount_cents: number | null;
};

// "Canceled by client · refunded $96.80" for the Canceled tab.
function cancelNote(b: Row): string | null {
  if (b.status !== "canceled") return null;
  const who = b.canceled_by === "client" ? "by client" : b.canceled_by === "admin" ? "by you" : null;
  const refund =
    b.refund_status === "failed"
      ? "refund FAILED"
      : b.refund_status === "no_refund"
        ? "no refund"
        : b.refund_amount_cents
          ? `refunded $${(b.refund_amount_cents / 100).toFixed(2)}`
          : null;
  return [who, refund].filter(Boolean).join(" · ") || null;
}

type Tab = "upcoming" | "past" | "canceled";
const TABS: { value: Tab; label: string }[] = [
  { value: "upcoming", label: "Upcoming" },
  { value: "past", label: "Past" },
  { value: "canceled", label: "Canceled" },
];

const dateFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: BUSINESS_TIME_ZONE,
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
});
const timeFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: BUSINESS_TIME_ZONE,
  hour: "numeric",
  minute: "2-digit",
});

const FIELD =
  "border-b border-border bg-transparent py-2 text-sm text-foreground outline-none focus:border-accent";

export default function BookingList({
  types,
}: {
  types: { id: string; name: string }[];
}) {
  const [tab, setTab] = useState<Tab>("upcoming");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [typeId, setTypeId] = useState("");
  const [source, setSource] = useState("");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Row[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const t = setTimeout(() => {
      setQ(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(
    async (signal: AbortSignal) => {
      setLoading(true);
      setError("");
      const params = new URLSearchParams({ status: tab, page: String(page) });
      if (q) params.set("q", q);
      if (typeId) params.set("typeId", typeId);
      if (source) params.set("source", source);
      try {
        const res = await fetch(`/api/admin/bookings?${params}`, { signal });
        const data: { bookings?: Row[]; hasMore?: boolean; error?: string } =
          await res.json().catch(() => ({}));
        if (!res.ok || !data.bookings) {
          setError(data.error ?? "Couldn't load bookings.");
          return;
        }
        const next = data.bookings;
        setRows((prev) => (page === 1 ? next : [...prev, ...next]));
        setHasMore(data.hasMore === true);
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        setError("Couldn't load bookings.");
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    },
    [tab, q, typeId, source, page],
  );

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on filter change
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  return (
    <div>
      <div className="mb-6 flex gap-6 border-b border-border">
        {TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            onClick={() => {
              setTab(t.value);
              setPage(1);
            }}
            className={`pb-3 text-xs uppercase tracking-[0.2em] transition-colors ${
              tab === t.value
                ? "border-b border-foreground text-foreground"
                : "text-muted hover:text-foreground"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name or email"
          aria-label="Search bookings"
          className={FIELD}
        />
        <select
          value={typeId}
          onChange={(e) => {
            setTypeId(e.target.value);
            setPage(1);
          }}
          aria-label="Appointment type"
          className={FIELD}
        >
          <option value="">All types</option>
          {types.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <select
          value={source}
          onChange={(e) => {
            setSource(e.target.value);
            setPage(1);
          }}
          aria-label="Source"
          className={FIELD}
        >
          <option value="">All sources</option>
          <option value="client">Client</option>
          <option value="admin">Admin</option>
        </select>
      </div>

      {error && <p className="mb-4 text-xs text-red-700">{error}</p>}

      {!loading && !error && rows.length === 0 && (
        <p className="text-muted">No bookings.</p>
      )}

      <ul>
        {rows.map((b) => (
          <li key={b.id} className="border-b border-border/60">
            <Link
              href={`/admin/bookings/${b.id}`}
              className="flex flex-col gap-2 py-4 transition-colors hover:bg-foreground/[0.03] sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <p className="text-sm text-foreground">
                  {dateFmt.format(new Date(b.start_time))}
                  <span className="text-muted">
                    {" "}
                    · {timeFmt.format(new Date(b.start_time))}–
                    {timeFmt.format(new Date(b.end_time))}
                  </span>
                </p>
                <p className="mt-1 text-sm text-foreground">
                  {b.client_name}{" "}
                  <span className="text-muted">{b.client_email ?? "No email"}</span>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-muted">{b.typeName}</span>
                <PaymentBadge payment={b.payment} link={false} />
                {cancelNote(b) && (
                  <span className={`text-xs ${b.refund_status === "failed" ? "text-red-700" : "text-muted"}`}>
                    {cancelNote(b)}
                  </span>
                )}
                {b.source === "admin" && <AdminBadge />}
                {b.series_id && <RepeatsBadge />}
              </div>
            </Link>
          </li>
        ))}
      </ul>

      {loading && <p className="py-4 text-xs text-muted">Loading…</p>}

      {hasMore && !loading && (
        <button
          type="button"
          onClick={() => setPage((p) => p + 1)}
          className="mt-6 border border-foreground px-6 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background"
        >
          Load more
        </button>
      )}
    </div>
  );
}
