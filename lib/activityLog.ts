import { getSupabaseClient } from "@/lib/supabase";

export type ActivityActor = "client" | "admin" | "system";

export type ActivityEntry = {
  bookingId?: string | null;
  galleryId?: string | null;
  invoiceId?: string | null;
  actor: ActivityActor;
  kind: string;
  summary: string;
  details?: Record<string, unknown> | null;
};

// Best-effort, like the email log: the action already happened, so a
// failure to record it is logged and swallowed.
export async function logActivity(entry: ActivityEntry): Promise<void> {
  try {
    const { error } = await getSupabaseClient().from("activity_log").insert({
      booking_id: entry.bookingId ?? null,
      gallery_id: entry.galleryId ?? null,
      invoice_id: entry.invoiceId ?? null,
      actor: entry.actor,
      kind: entry.kind,
      summary: entry.summary.slice(0, 500),
      details: entry.details ?? null,
    });
    if (error) console.error("Activity log insert failed:", error);
  } catch (err) {
    console.error("Activity log insert failed:", err);
  }
}
