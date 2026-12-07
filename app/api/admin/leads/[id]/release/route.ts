import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { isUuid } from "@/lib/adminBooking";
import { createInquiryDocument, ilikeExact, leadReleaseState, sameSigner, sendDocumentEmail } from "@/lib/documents/delivery";

// The release sent to inquiries. Only the model release exists today.
const INQUIRY_DOCUMENT = "model_release";

/**
 * POST /api/admin/leads/[id]/release — send the model release to a lead for
 * review and signing before they book. Reuses their open (unsigned) release
 * if there is one — including one already on a booking — so resending never
 * makes duplicates. When they book with this email, an unbooked release
 * attaches to that booking (lib/documents/delivery.ts adoptInquiryDocument).
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  if (!isUuid(id)) return Response.json({ error: "Lead not found." }, { status: 404 });

  const supabase = getSupabaseClient();
  const { data: lead, error: leadError } = await supabase
    .from("leads")
    .select("id, name, email")
    .eq("id", id)
    .maybeSingle();
  if (leadError) {
    console.error("lead release: lead load failed:", leadError);
    return Response.json({ error: "Failed to load lead." }, { status: 500 });
  }
  if (!lead) return Response.json({ error: "Lead not found." }, { status: 404 });

  const { data: open, error: openError } = await supabase
    .from("contracts")
    .select("id, client_name, client_email, signed, created_at, booking_id, appointment_date")
    .eq("template_type", INQUIRY_DOCUMENT)
    .eq("signer_role", "primary")
    .is("voided_at", null)
    .not("form_schema", "is", null)
    .ilike("client_email", ilikeExact(lead.email))
    .order("created_at", { ascending: false })
    .limit(50);
  if (openError) {
    console.error("lead release: lookup failed:", openError);
    return Response.json({ error: "Failed to check existing releases." }, { status: 500 });
  }
  // Same inbox, different person (e.g. a couple): not this lead's release.
  const theirs = (open ?? []).filter((r) => sameSigner(r.client_name, lead.name));
  const state = leadReleaseState(theirs, lead.email, new Date());
  const existing = state.open;
  if (!existing && state.signed) {
    return Response.json({ error: "They've already signed the release." }, { status: 409 });
  }

  let documentId = existing?.id ?? null;
  if (!documentId) {
    const created = await createInquiryDocument({
      documentType: INQUIRY_DOCUMENT,
      signerName: lead.name,
      signerEmail: lead.email,
    });
    if (!created.ok) return Response.json({ error: created.error }, { status: 400 });
    documentId = created.row.id;
  }

  const sent = await sendDocumentEmail(documentId);
  if (!sent.ok) {
    console.error("lead release: send failed:", sent.error);
    return Response.json({ error: "Created, but the email failed. Try again or copy the link.", documentId }, { status: 502 });
  }

  // Sending the release counts as contacting them.
  const { error: statusError } = await supabase
    .from("leads")
    .update({ status: "contacted", updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "new");
  if (statusError) console.error("lead release: status update failed:", statusError);

  return Response.json({ ok: true, documentId, resent: Boolean(existing) });
}
