import { BUSINESS_TIME_ZONE } from "@/lib/scheduling";

// Timestamps (created_at, expires_at, …) shown as the studio's calendar
// date — servers run in UTC, so without the zone an evening timestamp
// would show as the next day.
export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

// Same as formatDate, but for values that are a booking *instant*
// (e.g. start_time) rather than a bare created_at/administrative date —
// see the comment on formatTimeRange below for why an explicit
// timeZone is required for these. Use this instead of formatDate
// anywhere a booking's start_time/end_time is rendered as a date, and
// especially in client components (formatDate's other callers are all
// server components, so they don't hit the UTC-host/hydration-mismatch
// version of this bug).
export function formatBusinessDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

// "Fri, Dec 11, 3:00 PM" in the studio's time zone.
export function formatBusinessDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    timeZone: BUSINESS_TIME_ZONE,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

// "December 10, 2026 at 8:33 PM CST" — when a document was signed, shown on
// the signed view and the signed PDF. Explicit fields, not dateStyle/
// timeStyle: those can't be combined with timeZoneName and throw.
export function formatSignedTimestamp(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(iso));
}

// For bare calendar dates ("YYYY-MM-DD", e.g. an invoice line item's
// service date) — there's no instant to convert, so format in UTC, where
// midnight-UTC parsing lands; any other zone could shift it a day back.
export function formatDateOnly(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

// Shared between /admin/availability, /book, /manage/[token] and the
// booking emails (lib/email.ts) — all of them mean "the business's local
// time," never the host runtime's.
//
// Every toLocale* call below MUST pass an explicit timeZone: without one,
// these render in the host's zone, which is UTC on Vercel — a 7pm
// America/Chicago session would go out in a confirmation email as "2:00 AM"
// the next day. It also made /manage/[token] hydrate differently from its
// SSR output (server UTC vs. the browser's own zone). timeZoneName pins the
// abbreviation into the string so out-of-town clients can see this is CDT/CST,
// not necessarily their own local time.
export function formatTimeRange(startIso: string, endIso: string): string {
  const start = new Date(startIso);
  const end = new Date(endIso);
  const dateStr = start.toLocaleDateString("en-US", {
    timeZone: BUSINESS_TIME_ZONE,
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  const startTime = start.toLocaleTimeString("en-US", {
    timeZone: BUSINESS_TIME_ZONE,
    hour: "numeric",
    minute: "2-digit",
  });
  const endTime = end.toLocaleTimeString("en-US", {
    timeZone: BUSINESS_TIME_ZONE,
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
  return `${dateStr} · ${startTime}–${endTime}`;
}

// "$250" rather than "$250.00" for whole-dollar prices in client-facing
// display copy (booking list, FAQ answers); cents are kept when present.
export function formatPrice(cents: number): string {
  return formatCents(cents).replace(/\.00$/, "");
}

// A session's length for clients: "30 minutes", "4 hours", "1 hour 30
// minutes" — never "480 min".
export function formatSessionLength(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const hourPart = hours > 0 ? `${hours} hour${hours === 1 ? "" : "s"}` : "";
  const minutePart = rest > 0 ? `${rest} minute${rest === 1 ? "" : "s"}` : "";
  return [hourPart, minutePart].filter(Boolean).join(" ");
}

export function formatCents(cents: number): string {
  return (cents / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
  });
}

// Schema.org priceRange (e.g. for LocalBusiness JSON-LD): a whole-dollar
// "$min-$max" built from live prices rather than a hand-maintained guess.
// Returns null for an empty input so callers can omit the field entirely
// instead of asserting a range that doesn't exist.
export function formatPriceRange(pricesCents: number[]): string | null {
  if (pricesCents.length === 0) return null;
  const whole = (cents: number) => `$${Math.round(cents / 100)}`;
  const min = Math.min(...pricesCents);
  const max = Math.max(...pricesCents);
  return min === max ? whole(min) : `${whole(min)}-${whole(max)}`;
}

// BUSINESS.telephone (lib/seo.ts) as a US number for display, e.g.
// "+1-901-483-2391" -> "(901) 483-2391" — derived so the digits shown
// always match the number the tel: link actually dials.
export function formatPhoneDisplay(telephone: string): string {
  const digits = telephone.replace(/\D/g, "").replace(/^1/, "");
  if (digits.length !== 10) return telephone;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

// Podcast episode/video runtime — e.g. 2136 -> "35:36", 4106 -> "1:08:26".
export function formatDuration(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = Math.floor(totalSeconds % 60);
  const paddedSeconds = String(seconds).padStart(2, "0");
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${paddedSeconds}`;
  }
  return `${minutes}:${paddedSeconds}`;
}
