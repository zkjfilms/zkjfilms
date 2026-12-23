// Whether a gallery's booking has a signed, non-voided model release —
// checked before promoting client photos to the public site. On a couples
// booking every unvoided partner copy must be signed too.
import type { SupabaseClient } from "@supabase/supabase-js";
import { oneRel } from "@/lib/relations";

export type ReleaseStatus =
  | { kind: "signed"; signedAt: string }
  | { kind: "missing"; partnerUnsigned?: true }
  | { kind: "no_booking" };
export type ReleaseContractRow = {
  template_type: string;
  signed: boolean;
  signed_at: string | null;
  voided_at: string | null;
  signer_role?: string | null;
};

export function resolveReleaseStatus(
  bookingId: string | null,
  contracts: ReleaseContractRow[],
  opts: { couples?: boolean } = {},
): ReleaseStatus {
  if (!bookingId) return { kind: "no_booking" };
  const live = contracts.filter((c) => c.template_type === "model_release" && !c.voided_at);
  const isSigned = (c: ReleaseContractRow) => c.signed && !!c.signed_at;
  const primary = live.filter((c) => (c.signer_role ?? "primary") !== "partner");
  const partners = live.filter((c) => c.signer_role === "partner");
  const signedPrimary = primary.filter(isSigned);
  if (signedPrimary.length === 0) return { kind: "missing" };
  // A couples booking needs a partner copy at all, not just signed ones.
  if (opts.couples && partners.length === 0) return { kind: "missing", partnerUnsigned: true };
  if (partners.some((c) => !isSigned(c))) return { kind: "missing", partnerUnsigned: true };
  const times = [...signedPrimary, ...partners].map((c) => c.signed_at as string).sort();
  return { kind: "signed", signedAt: times[times.length - 1] };
}

export async function getReleaseStatus(supabase: SupabaseClient, bookingId: string | null): Promise<ReleaseStatus> {
  if (!bookingId) return { kind: "no_booking" };
  const { data, error } = await supabase
    .from("contracts")
    .select("template_type, signed, signed_at, voided_at, signer_role")
    .eq("booking_id", bookingId);
  if (error) throw error;
  const { data: booking, error: bookingError } = await supabase
    .from("bookings")
    .select("appointment_types(couples)")
    .eq("id", bookingId)
    .maybeSingle();
  if (bookingError) throw bookingError;
  const couples = !!oneRel(booking?.appointment_types as { couples: boolean } | { couples: boolean }[] | null)?.couples;
  return resolveReleaseStatus(bookingId, (data ?? []) as ReleaseContractRow[], { couples });
}
