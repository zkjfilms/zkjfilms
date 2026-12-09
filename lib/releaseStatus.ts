// Whether a gallery's booking has a signed, non-voided model release —
// checked before promoting client photos to the public site.
import type { SupabaseClient } from "@supabase/supabase-js";

export type ReleaseStatus = { kind: "signed"; signedAt: string } | { kind: "missing" } | { kind: "no_booking" };
export type ReleaseContractRow = { template_type: string; signed: boolean; signed_at: string | null; voided_at: string | null };

export function resolveReleaseStatus(bookingId: string | null, contracts: ReleaseContractRow[]): ReleaseStatus {
  if (!bookingId) return { kind: "no_booking" };
  const signed = contracts
    .filter((c) => c.template_type === "model_release" && c.signed && c.signed_at && !c.voided_at)
    .map((c) => c.signed_at as string)
    .sort();
  return signed.length > 0 ? { kind: "signed", signedAt: signed[signed.length - 1] } : { kind: "missing" };
}

export async function getReleaseStatus(supabase: SupabaseClient, bookingId: string | null): Promise<ReleaseStatus> {
  if (!bookingId) return { kind: "no_booking" };
  const { data, error } = await supabase
    .from("contracts")
    .select("template_type, signed, signed_at, voided_at")
    .eq("booking_id", bookingId);
  if (error) throw error;
  return resolveReleaseStatus(bookingId, (data ?? []) as ReleaseContractRow[]);
}
