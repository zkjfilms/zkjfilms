import type { SupabaseClient } from "@supabase/supabase-js";
import { ilikeExact } from "@/lib/documents/delivery";

// When someone books, any open lead from the same email (New or
// Contacted) is marked Booked — no manual follow-up needed. Never throws:
// a failure here must not affect the booking.
export async function markLeadsBooked(
  supabase: SupabaseClient,
  email: string | null | undefined,
): Promise<void> {
  const trimmed = email?.trim();
  if (!trimmed) return;
  try {
    const { error } = await supabase
      .from("leads")
      .update({ status: "booked" })
      .ilike("email", ilikeExact(trimmed))
      .in("status", ["new", "contacted"]);
    if (error) console.error("Lead auto-close failed:", error);
  } catch (err) {
    console.error("Lead auto-close failed:", err);
  }
}
