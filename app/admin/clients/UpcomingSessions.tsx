import Link from "next/link";
import { formatCents } from "@/lib/format";
import { groupByDay, type UpcomingSession } from "@/lib/clientRollup";
import { formatClockTime, utcIsoToBusinessDate, utcIsoToBusinessTime } from "@/lib/scheduling";

const WINDOW_DAYS = 14;

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function dayHeading(date: string, today: string): string {
  const label = new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "short",
    day: "numeric",
  });
  if (date === today) return `Today · ${label}`;
  if (date === addDays(today, 1)) return `Tomorrow · ${label}`;
  return label;
}

const clock = (iso: string) => formatClockTime(utcIsoToBusinessTime(iso));

// Every client's sessions over the next two weeks, by business-local day.
// The full upcoming list (any distance out) lives on /admin/bookings.
export default function UpcomingSessions({ sessions, now }: { sessions: UpcomingSession[]; now: Date }) {
  const today = utcIsoToBusinessDate(now.toISOString());
  const cutoff = addDays(today, WINDOW_DAYS);
  const soon = sessions.filter((s) => utcIsoToBusinessDate(s.startTime) < cutoff);
  const later = sessions.length - soon.length;
  const groups = groupByDay(soon, utcIsoToBusinessDate);

  return (
    <section className="mb-14">
      <div className="mb-4 flex items-end justify-between gap-4">
        <h2 className="text-xs uppercase tracking-[0.2em] text-foreground">
          Upcoming sessions <span className="text-muted">· next {WINDOW_DAYS} days</span>
        </h2>
        <Link
          href="/admin/bookings"
          className="text-xs uppercase tracking-[0.15em] text-accent hover:text-foreground"
        >
          All bookings
        </Link>
      </div>

      {groups.length === 0 ? (
        <p className="text-sm text-muted">
          Nothing booked in the next two weeks.{" "}
          <Link href="/admin/bookings/new" className="underline hover:text-foreground">
            Book a client
          </Link>
        </p>
      ) : (
        <div className="space-y-6">
          {groups.map((g) => (
            <div key={g.date}>
              <p className="mb-2 text-xs uppercase tracking-[0.15em] text-muted">{dayHeading(g.date, today)}</p>
              <ul className="divide-y divide-border/60 border-y border-border/60">
                {g.sessions.map((s) => (
                  <li key={s.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-3 text-sm">
                    <span className="w-40 shrink-0 whitespace-nowrap text-foreground">
                      {clock(s.startTime)}–{clock(s.endTime)}
                    </span>
                    <Link href={`/admin/bookings/${s.id}`} className="text-foreground hover:underline">
                      {s.clientName}
                    </Link>
                    <span className="text-muted">{s.typeName}</span>
                    {s.needsDocument && s.documentUnsigned && (
                      <span className="border border-accent px-2 py-0.5 text-[10px] uppercase tracking-[0.15em] text-accent">
                        Release unsigned
                      </span>
                    )}
                    {s.amountPaidCents ? (
                      <span className="text-muted">Paid {formatCents(s.amountPaidCents)}</span>
                    ) : null}
                    <span className="ml-auto flex gap-4 text-xs text-muted">
                      {s.clientPhone && (
                        <a href={`tel:${s.clientPhone}`} className="hover:text-foreground hover:underline">
                          {s.clientPhone}
                        </a>
                      )}
                      {s.clientEmail && (
                        <a href={`mailto:${s.clientEmail}`} className="hover:text-foreground hover:underline">
                          {s.clientEmail}
                        </a>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {later > 0 && (
        <p className="mt-4 text-xs text-muted">
          {later} more after that —{" "}
          <Link href="/admin/bookings" className="underline hover:text-foreground">
            see all upcoming in Bookings
          </Link>
        </p>
      )}
    </section>
  );
}
