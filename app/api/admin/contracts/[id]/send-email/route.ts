import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { sendSigningLinkEmail } from "@/lib/email";
import { sendDocumentEmail } from "@/lib/documents/delivery";
import { withEmailRefs } from "@/lib/emailLog";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await params;

  const supabase = getSupabaseClient();
  const { data: contract, error } = await supabase
    .from("contracts")
    .select("id, client_name, client_email, voided_at, signed, form_schema")
    .eq("id", id)
    .maybeSingle();

  if (error) {
    console.error("Failed to load contract:", error);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }

  if (!contract) {
    return Response.json({ error: "Contract not found." }, { status: 404 });
  }

  if (contract.signed) {
    return Response.json({ error: "Already signed." }, { status: 409 });
  }
  if (contract.voided_at) {
    return Response.json({ error: "This contract was voided." }, { status: 409 });
  }
  if (!contract.client_email) {
    return Response.json({ error: "This contract has no client email." }, { status: 409 });
  }

  // Schema documents get the role/session-aware email (it records email_sent).
  if (contract.form_schema !== null) {
    const docResult = await sendDocumentEmail(id);
    if (!docResult.ok) {
      console.error("Failed to send document email:", docResult.error);
      return Response.json({ error: "Failed to send email." }, { status: 502 });
    }
    return Response.json({ ok: true });
  }

  const result = await withEmailRefs({ contractId: contract.id }, () =>
    sendSigningLinkEmail({
      id: contract.id,
      client_name: contract.client_name,
      client_email: contract.client_email,
    }),
  );

  if (!result.ok) {
    console.error("Failed to send signing-link email:", result.error);
    return Response.json({ error: "Failed to send email." }, { status: 502 });
  }

  const { error: updateError } = await supabase
    .from("contracts")
    .update({ email_sent: true, email_sent_at: new Date().toISOString() })
    .eq("id", id);

  if (updateError) {
    // The email did send successfully — don't fail the request over a
    // bookkeeping update, but the dashboard's status will lag until it's
    // retried.
    console.error("Email sent but failed to record email_sent flag:", updateError);
  }

  return Response.json({ ok: true });
}
