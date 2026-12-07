import { requireAdmin } from "@/lib/adminAccess";
import { isUuid } from "@/lib/adminBooking";
import { getSupabaseClient } from "@/lib/supabase";
import { utcIsoToBusinessDate } from "@/lib/scheduling";
import { renderSignedDocumentPdf } from "@/lib/documents/pdf";
import { documentPdfFilename } from "@/lib/documents/filename";
import { getDocumentSchema, type DocumentSchema, type SignedFormData } from "@/lib/documents/schema";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { id } = await params;
  if (!isUuid(id)) return Response.json({ error: "Not found." }, { status: 404 });

  const { data: row, error } = await getSupabaseClient()
    .from("contracts")
    .select(
      "id, template_type, client_name, contract_text, signed, signed_at, signer_ip, signer_user_agent, signature_png, form_schema, form_data, signer_role, appointment_date",
    )
    .eq("id", id)
    .maybeSingle();
  if (error) {
    console.error("Failed to load contract for pdf:", error);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
  if (!row || !row.signed) return Response.json({ error: "Not found." }, { status: 404 });

  const schema = (row.form_schema as DocumentSchema | null) ?? getDocumentSchema(row.template_type);
  const form = row.form_data as SignedFormData | null;
  if (!schema || !form) return Response.json({ error: "Not found." }, { status: 404 });

  const signedAt = row.signed_at ?? new Date().toISOString();
  const bytes = await renderSignedDocumentPdf({
    schema,
    contractText: row.contract_text,
    signerRole: row.signer_role === "partner" ? "partner" : "primary",
    form,
    signaturePng: row.signature_png ?? null,
    signedAt,
    signerIp: row.signer_ip ?? null,
    signerUserAgent: row.signer_user_agent ?? null,
    contractId: row.id,
  });
  const filename = documentPdfFilename(row.client_name, utcIsoToBusinessDate(row.appointment_date ?? signedAt));

  return new Response(bytes as BodyInit, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
