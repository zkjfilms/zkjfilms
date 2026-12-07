"use client";

import Link from "next/link";
import { useState } from "react";
import { formatBusinessDate, formatCents, formatTimeRange } from "@/lib/format";
import type { ClientRollup, ClientSession } from "@/lib/clientRollup";

function bookAgainHref(client: ClientRollup): string {
  // By booking id, so no personal details land in the URL or history.
  const anchor = client.lastSession ?? client.nextSession;
  if (anchor) return `/admin/bookings/new?from=${anchor.id}`;
  return "/admin/bookings/new";
}

function SessionLink({ session, withTime }: { session: ClientSession; withTime?: boolean }) {
  return (
    <Link href={`/admin/bookings/${session.id}`} className="hover:text-foreground hover:underline">
      {withTime ? formatTimeRange(session.startTime, session.endTime) : formatBusinessDate(session.startTime)}
    </Link>
  );
}

function SessionList({ title, sessions }: { title: string; sessions: ClientSession[] }) {
  if (sessions.length === 0) return null;
  return (
    <div>
      <p className="mb-1 text-[11px] uppercase tracking-[0.15em] text-foreground">{title}</p>
      <ul className="space-y-1 text-xs text-muted">
        {sessions.map((s) => (
          <li key={s.id}>
            <Link href={`/admin/bookings/${s.id}`} className="hover:text-foreground hover:underline">
              {s.typeName} · {formatTimeRange(s.startTime, s.endTime)}
              {s.amountPaidCents ? ` · ${formatCents(s.amountPaidCents)}` : ""}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ClientRow({ client }: { client: ClientRollup }) {
  const [expanded, setExpanded] = useState(false);
  const more = client.upcoming.length - 1;

  return (
    <>
      <tr className="border-b border-border/60 align-top">
        <td className="py-3 pr-4 text-foreground">
          {(client.lastSession ?? client.nextSession) ? (
            <Link
              href={`/admin/clients/${(client.lastSession ?? client.nextSession)!.id}`}
              className="hover:text-accent hover:underline"
            >
              {client.name}
            </Link>
          ) : (
            client.name
          )}
        </td>
        <td className="py-3 pr-4 text-muted">
          {client.email ? (
            <a href={`mailto:${client.email}`} className="hover:text-foreground hover:underline">
              {client.email}
            </a>
          ) : (
            "No email"
          )}
          {client.phone && (
            <div>
              <a href={`tel:${client.phone}`} className="hover:text-foreground hover:underline">
                {client.phone}
              </a>
            </div>
          )}
        </td>
        <td className="py-3 pr-4 text-foreground">
          {client.nextSession ? (
            <>
              <SessionLink session={client.nextSession} withTime />
              {more > 0 && <div className="text-xs text-muted">+{more} more booked</div>}
            </>
          ) : (
            <span className="text-muted">—</span>
          )}
        </td>
        <td className="whitespace-nowrap py-3 pr-4 text-muted">
          {client.lastSession ? <SessionLink session={client.lastSession} /> : "—"}
        </td>
        <td className="py-3 pr-4 text-muted">{client.bookingCount}</td>
        <td className="py-3 pr-4 text-muted">{formatCents(client.totalPaidCents)}</td>
        <td className="whitespace-nowrap py-3">
          <Link
            href={bookAgainHref(client)}
            className="mr-4 text-xs uppercase tracking-[0.15em] text-accent hover:text-foreground"
          >
            Book again
          </Link>
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="text-xs text-muted underline-offset-4 transition-colors hover:text-foreground hover:underline"
          >
            {expanded ? "Hide" : "View bookings"}
          </button>
        </td>
      </tr>
      {expanded && (
        <tr className="border-b border-border/60 bg-border/10">
          <td colSpan={7} className="space-y-3 py-3 pr-4">
            <SessionList title="Upcoming" sessions={client.upcoming} />
            <SessionList title="Past" sessions={client.past} />
          </td>
        </tr>
      )}
    </>
  );
}

export default function ClientDirectoryList({ clients }: { clients: ClientRollup[] }) {
  const [query, setQuery] = useState("");
  const [upcomingOnly, setUpcomingOnly] = useState(false);
  const withUpcoming = clients.filter((c) => c.nextSession).length;

  const q = query.trim().toLowerCase();
  const digits = q.replace(/\D/g, "");
  const shown = clients.filter((c) => {
    if (upcomingOnly && !c.nextSession) return false;
    if (!q) return true;
    return (
      c.name.toLowerCase().includes(q) ||
      (c.email ?? "").toLowerCase().includes(q) ||
      (digits.length >= 3 && (c.phone ?? "").replace(/\D/g, "").includes(digits))
    );
  });

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-6">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name, email or phone"
          className="w-full max-w-xs border-b border-border bg-transparent py-2 text-sm text-foreground outline-none focus:border-accent"
        />
        <label className="flex items-center gap-2 text-sm text-foreground">
          <input type="checkbox" checked={upcomingOnly} onChange={(e) => setUpcomingOnly(e.target.checked)} />
          Only clients with upcoming sessions ({withUpcoming})
        </label>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[960px] border-collapse text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs uppercase tracking-[0.15em] text-muted">
              <th className="py-3 pr-4 font-normal">Name</th>
              <th className="py-3 pr-4 font-normal">Contact</th>
              <th className="py-3 pr-4 font-normal">Next Session</th>
              <th className="py-3 pr-4 font-normal">Last Session</th>
              <th className="py-3 pr-4 font-normal"># Bookings</th>
              <th className="py-3 pr-4 font-normal">Total Paid</th>
              <th className="py-3 font-normal"></th>
            </tr>
          </thead>
          <tbody>
            {shown.map((client) => (
              <ClientRow key={client.key} client={client} />
            ))}
          </tbody>
        </table>
        {shown.length === 0 && <p className="py-6 text-sm text-muted">No clients match.</p>}
      </div>
    </div>
  );
}
