import { requireAdmin } from "@/lib/adminAccess";
import { isUuid } from "@/lib/adminBooking";
import { getSupabaseClient } from "@/lib/supabase";
import { createDocumentForBooking, sendDocumentEmail } from "@/lib/documents/delivery";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { id } = await params;
  if (!isUuid(id)) return Response.json({ error: "Document not found." }, { status: 404 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }
  const resend = typeof body === "object" && body !== null && (body as Record<string, unknown>).resend === true;

  const supabase = getSupabaseClient();
  const { data: row, error } = await supabase
    .from("contracts")
    .select("id, booking_id, signer_role, client_name, client_email, voided_at")
    .eq("id", id)
    .maybeSingle();
  if (error) {
    console.error("Failed to load contract:", error);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
  if (!row) return Response.json({ error: "Document not found." }, { status: 404 });
  if (row.voided_at) return Response.json({ error: "This document is already voided." }, { status: 409 });

  // Conditional update guards against a concurrent void.
  const { data: updated, error: updateError } = await supabase
    .from("contracts")
    .update({ voided_at: new Date().toISOString() })
    .eq("id", id)
    .is("voided_at", null)
    .select("id");
  if (updateError) {
    console.error("Failed to void contract:", updateError);
    return Response.json({ error: "Failed to void document." }, { status: 500 });
  }
  if (!updated || updated.length === 0) {
    return Response.json({ error: "This document is already voided." }, { status: 409 });
  }

  if (!resend || !row.booking_id) return Response.json({ ok: true, emailed: false });

  const created = await createDocumentForBooking({
    bookingId: row.booking_id,
    role: row.signer_role === "partner" ? "partner" : "primary",
    signerName: row.client_name,
    signerEmail: row.client_email,
  });
  if (!created.ok) {
    return Response.json(
      { ok: true, emailed: false, resendError: created.error },
      { status: 200 },
    );
  }
  let emailed = false;
  if (created.row.client_email) {
    const sent = await sendDocumentEmail(created.row.id);
    if (sent.ok) emailed = true;
    else console.error("admin void: resend email failed:", sent.error);
  }
  return Response.json({ ok: true, newDocumentId: created.row.id, emailed });
}
