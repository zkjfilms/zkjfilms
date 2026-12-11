import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseClient } from "@/lib/supabase";
import { fetchActiveSchedules, settle } from "@/lib/schedulesDb";
import { ensureFreshBusyBlocks } from "@/lib/googleCalendar";
import {
  resolveHoursForDate,
  businessDayUtcBounds,
  businessLocalToUtcIso,
  type AvailabilityOverride,
} from "@/lib/scheduling";
import type { ClashBooking } from "@/lib/adminBookingClashes";
import { coveringInvoice, INVOICE_COVERAGE_SELECT } from "@/lib/adminBooking";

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
  await ensureFreshBusyBlocks();
  const supabase = getSupabaseClient();
  const { startUtc, endUtc } = businessDayUtcBounds(date);

  const [schedules, overrides, blocked, bookings, busy] = await Promise.all([
    settle(fetchActiveSchedules(supabase)),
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
      // Overlap, not "starts today": a multi-day event blocks every day.
      .lt("start_time", endUtc)
      .gt("end_time", startUtc),
  ]);
  for (const r of [schedules, overrides, blocked, bookings, busy]) {
    if (r.error) throw r.error;
  }

  const overridesShaped: AvailabilityOverride[] = (overrides.data ?? []).map((o) => ({
    date: o.date,
    startTime: o.start_time,
    endTime: o.end_time,
    isClosed: o.is_closed,
  }));

  return {
    hours: resolveHoursForDate(date, schedules.data ?? [], overridesShaped),
    blockedTimes: (blocked.data ?? []).map((b) => ({
      startTime: b.start_time,
      endTime: b.end_time,
      reason: b.reason ?? null,
    })),
    // Clipped to this day, since one Google event can span several days.
    busyBlocks: (busy.data ?? []).map((b) => ({
      startMinutes: Math.max(0, toLocalMinutes(b.start_time, date)),
      endMinutes: Math.min(24 * 60, toLocalMinutes(b.end_time, date)),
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
  booking_id: string | null;
  status: "open" | "paid";
  hosted_invoice_url: string | null;
  stripe_invoice_id: string;
  viaSeries: boolean;
};

// The open or paid invoice covering exactly this booking (its own
// bookings.invoice_id, or a legacy invoices.booking_id link — see
// coveringInvoice). Throws on query errors so callers never mistake a
// failed read for "not invoiced".
export async function findCoveringInvoice(
  supabase: SupabaseClient,
  bookingId: string,
): Promise<CoveringInvoice | null> {
  const { data, error } = await supabase
    .from("bookings")
    .select(`id, ${INVOICE_COVERAGE_SELECT}`)
    .eq("id", bookingId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const picked = coveringInvoice(
    { id: bookingId },
    data.invoice as unknown as CoverageRow | CoverageRow[] | null,
    data.linked_invoices as unknown as CoverageRow[] | null,
  );
  if (!picked) return null;
  return { ...picked.invoice, status: picked.invoice.status as CoveringInvoice["status"], viaSeries: picked.viaSeries };
}

type CoverageRow = {
  id: string;
  booking_id: string | null;
  status: string;
  hosted_invoice_url: string | null;
  stripe_invoice_id: string;
};
