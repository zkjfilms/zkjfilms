import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseClient } from "@/lib/supabase";
import {
  resolveHoursForDate,
  businessDayUtcBounds,
  businessLocalToUtcIso,
  type AvailabilityRule,
  type AvailabilityOverride,
} from "@/lib/scheduling";
import type { ClashBooking } from "@/lib/adminBookingClashes";
import { pickCoveringInvoice } from "@/lib/adminBooking";

// Minutes since business-local midnight of `date`. Computed from the real
// UTC instant of local midnight, so DST-change days (23/25 hours) are exact.
export function toLocalMinutes(utcIso: string, date: string): number {
  const midnight = Date.parse(businessLocalToUtcIso(date, "00:00"));
  return Math.round((Date.parse(utcIso) - midnight) / 60000);
}

// Everything the admin clash check needs for one business-local day.
// Throws on any query error: an empty result from a failed read would look
// like "everything is free".
export async function loadDayContext(date: string): Promise<{
  hours: { startTime: string; endTime: string } | null;
  blockedTimes: { startTime: string; endTime: string; reason: string | null }[];
  busyBlocks: { startMinutes: number; endMinutes: number }[];
  bookings: ClashBooking[];
}> {
  const supabase = getSupabaseClient();
  const { startUtc, endUtc } = businessDayUtcBounds(date);

  const [rules, overrides, blocked, bookings, busy] = await Promise.all([
    supabase.from("availability_rules").select("day_of_week, start_time, end_time"),
    supabase
      .from("availability_overrides")
      .select("date, start_time, end_time, is_closed")
      .eq("date", date),
    supabase.from("blocked_times").select("start_time, end_time, reason").eq("date", date),
    supabase
      .from("bookings")
      .select("id, client_name, start_time, end_time, status, pending_expires_at")
      .gte("start_time", startUtc)
      .lt("start_time", endUtc)
      .in("status", ["pending", "confirmed"]),
    supabase
      .from("google_busy_blocks_cache")
      .select("start_time, end_time")
      .gte("start_time", startUtc)
      .lt("start_time", endUtc),
  ]);
  for (const r of [rules, overrides, blocked, bookings, busy]) {
    if (r.error) throw r.error;
  }

  const rulesShaped: AvailabilityRule[] = (rules.data ?? []).map((r) => ({
    dayOfWeek: r.day_of_week,
    startTime: r.start_time,
    endTime: r.end_time,
  }));
  const overridesShaped: AvailabilityOverride[] = (overrides.data ?? []).map((o) => ({
    date: o.date,
    startTime: o.start_time,
    endTime: o.end_time,
    isClosed: o.is_closed,
  }));

  return {
    hours: resolveHoursForDate(date, rulesShaped, overridesShaped),
    blockedTimes: (blocked.data ?? []).map((b) => ({
      startTime: b.start_time,
      endTime: b.end_time,
      reason: b.reason ?? null,
    })),
    busyBlocks: (busy.data ?? []).map((b) => ({
      startMinutes: toLocalMinutes(b.start_time, date),
      endMinutes: toLocalMinutes(b.end_time, date),
    })),
    bookings: (bookings.data ?? []).map((b) => ({
      id: b.id,
      clientName: b.client_name,
      startMinutes: toLocalMinutes(b.start_time, date),
      endMinutes: toLocalMinutes(b.end_time, date),
      status: b.status,
      pendingExpiresAt: b.pending_expires_at ?? null,
    })),
  };
}

export type CoveringInvoice = {
  id: string;
  booking_id: string;
  status: "open" | "paid";
  hosted_invoice_url: string | null;
  stripe_invoice_id: string;
  viaSeries: boolean;
};

// The open or paid invoice that covers this booking: one linked to the
// booking itself, or — for a repeat series, which is billed on a single
// invoice linked to its first booking — one linked to an earlier booking
// in the same series. Throws on query errors so callers never mistake a
// failed read for "not invoiced".
export async function findSeriesInvoice(
  supabase: SupabaseClient,
  booking: { id: string; start_time: string; series_id: string | null },
): Promise<CoveringInvoice | null> {
  const startById = new Map<string, string>([[booking.id, booking.start_time]]);
  if (booking.series_id) {
    const { data: siblings, error } = await supabase
      .from("bookings")
      .select("id, start_time")
      .eq("series_id", booking.series_id)
      .neq("id", booking.id);
    if (error) throw error;
    for (const s of siblings ?? []) startById.set(s.id, s.start_time);
  }

  const { data: invoices, error } = await supabase
    .from("invoices")
    .select("id, booking_id, status, hosted_invoice_url, stripe_invoice_id")
    .in("booking_id", [...startById.keys()])
    .in("status", ["open", "paid"]);
  if (error) throw error;

  const picked = pickCoveringInvoice(
    booking,
    (invoices ?? []).map((i) => ({ ...i, linkedStartTime: startById.get(i.booking_id) ?? "" })),
  );
  if (!picked) return null;
  const i = picked.invoice;
  return {
    id: i.id,
    booking_id: i.booking_id,
    status: i.status as CoveringInvoice["status"],
    hosted_invoice_url: i.hosted_invoice_url,
    stripe_invoice_id: i.stripe_invoice_id,
    viaSeries: picked.viaSeries,
  };
}
