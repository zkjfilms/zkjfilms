import { clientKey } from "./clientDirectory";

// Pure rollup behind /admin/clients: one entry per client (keyed by
// clientKey — email, or name when booked without one), split into
// upcoming and past sessions, plus the cross-client upcoming list.

export type RollupBookingRow = {
  id: string;
  client_name: string;
  client_email: string | null;
  client_phone: string | null;
  start_time: string;
  end_time: string;
  amount_paid_cents: number | null;
  typeName: string;
  needsDocument: boolean;
  documentUnsigned: boolean;
};

export type ClientSession = {
  id: string;
  typeName: string;
  startTime: string;
  endTime: string;
  amountPaidCents: number | null;
};

export type UpcomingSession = ClientSession & {
  clientKey: string;
  clientName: string;
  clientEmail: string | null;
  clientPhone: string | null;
  needsDocument: boolean;
  documentUnsigned: boolean;
};

export type ClientRollup = {
  key: string;
  name: string;
  email: string | null;
  phone: string | null;
  bookingCount: number;
  totalPaidCents: number;
  nextSession: ClientSession | null;
  lastSession: ClientSession | null;
  upcoming: ClientSession[]; // soonest first
  past: ClientSession[]; // newest first
};

// A session still running (started, not ended) counts as upcoming — it's
// what the owner needs to see today.
export function isUpcoming(endTime: string, now: Date): boolean {
  return new Date(endTime).getTime() > now.getTime();
}

const byStartAsc = (a: ClientSession, b: ClientSession) => a.startTime.localeCompare(b.startTime);

export function buildClientRollups(
  rows: RollupBookingRow[],
  now: Date,
): { clients: ClientRollup[]; upcoming: UpcomingSession[] } {
  const byKey = new Map<string, ClientRollup & { latestStart: string }>();
  const upcoming: UpcomingSession[] = [];

  for (const row of rows) {
    const key = clientKey(row.client_name, row.client_email);
    const session: ClientSession = {
      id: row.id,
      typeName: row.typeName,
      startTime: row.start_time,
      endTime: row.end_time,
      amountPaidCents: row.amount_paid_cents,
    };
    let client = byKey.get(key);
    if (!client) {
      client = {
        key,
        name: row.client_name,
        email: row.client_email,
        phone: row.client_phone,
        bookingCount: 0,
        totalPaidCents: 0,
        nextSession: null,
        lastSession: null,
        upcoming: [],
        past: [],
        latestStart: row.start_time,
      };
      byKey.set(key, client);
    }
    // Contact details come from the client's most recent booking.
    if (row.start_time > client.latestStart) {
      client.latestStart = row.start_time;
      client.name = row.client_name;
      client.email = row.client_email;
      client.phone = row.client_phone;
    }
    client.bookingCount += 1;
    client.totalPaidCents += row.amount_paid_cents ?? 0;
    if (isUpcoming(row.end_time, now)) {
      client.upcoming.push(session);
      upcoming.push({ ...session, clientKey: key, clientName: row.client_name, clientEmail: row.client_email, clientPhone: row.client_phone, needsDocument: row.needsDocument, documentUnsigned: row.documentUnsigned });
    } else {
      client.past.push(session);
    }
  }

  const clients: ClientRollup[] = [];
  for (const entry of byKey.values()) {
    const c: ClientRollup = {
      key: entry.key,
      name: entry.name,
      email: entry.email,
      phone: entry.phone,
      bookingCount: entry.bookingCount,
      totalPaidCents: entry.totalPaidCents,
      nextSession: null,
      lastSession: null,
      upcoming: entry.upcoming,
      past: entry.past,
    };
    c.upcoming.sort(byStartAsc);
    c.past.sort((a, b) => byStartAsc(b, a));
    c.nextSession = c.upcoming[0] ?? null;
    c.lastSession = c.past[0] ?? null;
    clients.push(c);
  }
  // Clients with a session coming up first (soonest first), then everyone
  // else by most recent session.
  clients.sort((a, b) => {
    if (a.nextSession && b.nextSession) return byStartAsc(a.nextSession, b.nextSession);
    if (a.nextSession) return -1;
    if (b.nextSession) return 1;
    return (b.lastSession?.startTime ?? "").localeCompare(a.lastSession?.startTime ?? "");
  });
  upcoming.sort(byStartAsc);
  return { clients, upcoming };
}

// Groups the upcoming list by business-local day, for the "Upcoming
// sessions" panel. `dayOf` maps an ISO instant to YYYY-MM-DD.
export function groupByDay<T extends { startTime: string }>(
  sessions: T[],
  dayOf: (iso: string) => string,
): { date: string; sessions: T[] }[] {
  const groups: { date: string; sessions: T[] }[] = [];
  for (const s of sessions) {
    const date = dayOf(s.startTime);
    const last = groups[groups.length - 1];
    if (last && last.date === date) last.sessions.push(s);
    else groups.push({ date, sessions: [s] });
  }
  return groups;
}
