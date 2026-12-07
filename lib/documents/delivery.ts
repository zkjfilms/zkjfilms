import { getSupabaseClient } from "@/lib/supabase";
import { SITE_URL } from "@/lib/seo";
import { fillTemplate } from "@/lib/contracts";
import { formatTimeRange } from "@/lib/format";
import { utcIsoToBusinessDate } from "@/lib/scheduling";
import { sendDocumentSigningEmail, sendDocumentSignedEmails } from "@/lib/email";
import { renderSignedDocumentPdf } from "@/lib/documents/pdf";
import {
  getDocumentSchema,
  missingMarkers,
  summarizeAnswers,
  type DocumentSchema,
  type SignedFormData,
} from "@/lib/documents/schema";

export type DocumentRow = {
  id: string;
  template_type: string;
  client_name: string;
  client_email: string | null;
  signed: boolean;
  signed_at: string | null;
  voided_at: string | null;
  signer_role: "primary" | "partner";
  email_sent_at: string | null;
  created_at: string;
  booking_id: string | null;
  series_id: string | null;
};

const ROW_COLUMNS =
  "id, template_type, client_name, client_email, signed, signed_at, voided_at, signer_role, email_sent_at, created_at, booking_id, series_id";

const NEEDS_EDIT = "The document template needs editing before it can be sent.";

type BookingForDoc = {
  id: string;
  client_name: string;
  client_email: string | null;
  start_time: string;
  end_time: string;
  series_id: string | null;
  appointment_types: { name: string; booking_document: string | null } | { name: string; booking_document: string | null }[] | null;
};

async function loadBooking(bookingId: string): Promise<BookingForDoc | null> {
  const { data, error } = await getSupabaseClient()
    .from("bookings")
    .select("id, client_name, client_email, start_time, end_time, series_id, appointment_types(name, booking_document)")
    .eq("id", bookingId)
    .maybeSingle();
  if (error || !data) {
    if (error) console.error("document delivery: booking load failed:", error);
    return null;
  }
  return data as unknown as BookingForDoc;
}

function typeOf(booking: BookingForDoc): { name: string; booking_document: string | null } | null {
  const rel = booking.appointment_types;
  if (!rel) return null;
  return Array.isArray(rel) ? (rel[0] ?? null) : rel;
}

async function findActivePrimary(booking: BookingForDoc, templateType: string): Promise<DocumentRow | null> {
  const filter = booking.series_id
    ? `booking_id.eq.${booking.id},series_id.eq.${booking.series_id}`
    : `booking_id.eq.${booking.id}`;
  const { data, error } = await getSupabaseClient()
    .from("contracts")
    .select(ROW_COLUMNS)
    .eq("template_type", templateType)
    .eq("signer_role", "primary")
    .is("voided_at", null)
    .or(filter)
    .order("created_at", { ascending: true })
    .limit(1);
  if (error) {
    console.error("document delivery: lookup failed:", error);
    return null;
  }
  return ((data ?? [])[0] as DocumentRow | undefined) ?? null;
}

async function insertDocument(
  booking: BookingForDoc,
  documentType: string,
  schema: DocumentSchema,
  role: "primary" | "partner",
  signerName: string,
  signerEmail: string | null,
): Promise<{ ok: true; row: DocumentRow } | { ok: false; error: string; code?: string }> {
  const supabase = getSupabaseClient();
  const { data: template, error: tplError } = await supabase
    .from("templates")
    .select("content")
    .eq("template_type", documentType)
    .maybeSingle();
  if (tplError || !template) {
    console.error(`document delivery: failed to load ${documentType} template:`, tplError);
    return { ok: false, error: "Document template not found." };
  }
  const content = String(template.content ?? "");
  if (content.includes("PLACEHOLDER TEXT") || missingMarkers(content, schema).length > 0) {
    console.error(`document delivery: ${documentType} template needs editing (placeholder text or missing field markers).`);
    return { ok: false, error: NEEDS_EDIT };
  }
  const contractText = fillTemplate(content, {
    clientName: signerName,
    clientEmail: signerEmail ?? "",
    sessionType: typeOf(booking)?.name ?? "",
    sessionDate: formatTimeRange(booking.start_time, booking.end_time),
  });
  const { data, error } = await supabase
    .from("contracts")
    .insert({
      template_type: documentType,
      client_name: signerName,
      client_email: signerEmail,
      contract_text: contractText,
      form_schema: schema,
      booking_id: booking.id,
      series_id: booking.series_id,
      signer_role: role,
      appointment_date: booking.start_time,
    })
    .select(ROW_COLUMNS)
    .single();
  if (error || !data) {
    return { ok: false, error: error?.message ?? "Insert failed.", code: error?.code };
  }
  return { ok: true, row: data as DocumentRow };
}

export async function ensureBookingDocument(bookingId: string): Promise<DocumentRow | null> {
  const booking = await loadBooking(bookingId);
  if (!booking) return null;
  const documentType = typeOf(booking)?.booking_document ?? null;
  if (!documentType) return null;
  const schema = getDocumentSchema(documentType);
  if (!schema) {
    console.error(`document delivery: no schema for document type ${documentType}`);
    return null;
  }
  const existing = await findActivePrimary(booking, documentType);
  if (existing) {
    // An email added to the booking after the document was created.
    if (!existing.client_email && !existing.signed && booking.client_email) {
      const { error } = await getSupabaseClient()
        .from("contracts")
        .update({ client_email: booking.client_email })
        .eq("id", existing.id)
        .eq("signed", false);
      if (error) console.error("document delivery: failed to backfill client_email:", error);
      else return { ...existing, client_email: booking.client_email };
    }
    return existing;
  }

  const result = await insertDocument(booking, documentType, schema, "primary", booking.client_name, booking.client_email);
  if (result.ok) return result.row;
  if (result.code === "23505") return findActivePrimary(booking, documentType);
  console.error("document delivery: create failed:", result.error);
  return null;
}

export async function createDocumentForBooking(params: {
  bookingId: string;
  role: "primary" | "partner";
  signerName: string;
  signerEmail: string | null;
}): Promise<{ ok: true; row: DocumentRow } | { ok: false; error: string }> {
  const booking = await loadBooking(params.bookingId);
  if (!booking) return { ok: false, error: "Booking not found." };
  const documentType = typeOf(booking)?.booking_document ?? null;
  if (!documentType) return { ok: false, error: "This appointment type has no document." };
  const schema = getDocumentSchema(documentType);
  if (!schema) return { ok: false, error: "Unknown document type." };
  const result = await insertDocument(booking, documentType, schema, params.role, params.signerName, params.signerEmail);
  if (!result.ok) {
    return {
      ok: false,
      error: result.code === "23505" ? "An active document already exists for this booking." : result.error,
    };
  }
  return result;
}

export async function sendDocumentEmail(contractId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const supabase = getSupabaseClient();
    const { data: row, error } = await supabase
      .from("contracts")
      .select("id, client_name, client_email, signer_role, signed, booking_id, series_id, appointment_date, form_schema, template_type")
      .eq("id", contractId)
      .maybeSingle();
    if (error || !row) return { ok: false, error: "Document not found." };

    let sessionWhen = "";
    let primaryName: string | null = null;
    let toEmail: string | null = row.client_email;
    if (row.booking_id) {
      const { data: linked } = await supabase
        .from("bookings")
        .select("start_time, end_time, client_name, client_email")
        .eq("id", row.booking_id)
        .maybeSingle();
      let booking = linked;
      if (row.series_id) {
        // Series document: the session shown is the earliest still-confirmed
        // booking in the series (the linked booking may be canceled).
        const { data: next } = await supabase
          .from("bookings")
          .select("start_time, end_time, client_name, client_email")
          .eq("series_id", row.series_id)
          .eq("status", "confirmed")
          .order("start_time", { ascending: true })
          .limit(1);
        if (next?.[0]) booking = next[0];
      }
      if (booking) {
        sessionWhen = formatTimeRange(booking.start_time, booking.end_time);
        primaryName = booking.client_name;
      }
      // An email added to the booking after the document was created.
      if (!toEmail && row.signer_role !== "partner" && !row.signed && linked?.client_email) {
        toEmail = linked.client_email as string;
        const { error: emailErr } = await supabase.from("contracts").update({ client_email: toEmail }).eq("id", contractId);
        if (emailErr) console.error("document delivery: failed to backfill client_email:", emailErr);
      }
    }
    const schema = (row.form_schema as DocumentSchema | null) ?? getDocumentSchema(row.template_type);
    const role = row.signer_role === "partner" ? "partner" : "primary";
    if (role === "partner" && row.booking_id) {
      const { data: primary } = await supabase
        .from("contracts")
        .select("client_name")
        .eq("booking_id", row.booking_id)
        .eq("signer_role", "primary")
        .is("voided_at", null)
        .limit(1);
      primaryName = (primary?.[0]?.client_name as string | undefined) ?? primaryName;
    }

    const result = await sendDocumentSigningEmail({
      to: toEmail,
      signerName: row.client_name,
      title: schema?.title ?? "Model release",
      url: `${SITE_URL}/sign/${row.id}`,
      sessionWhen: sessionWhen || "your upcoming session",
      role,
      primaryName,
    });
    if (!result.ok) return result;

    const { error: updateError } = await supabase
      .from("contracts")
      .update({ email_sent: true, email_sent_at: new Date().toISOString() })
      .eq("id", contractId);
    if (updateError) console.error("document delivery: failed to mark email sent:", updateError);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Unknown error." };
  }
}

export async function deliverBookingDocument(bookingId: string, opts: { send: boolean }): Promise<void> {
  try {
    const row = await ensureBookingDocument(bookingId);
    if (!row || !opts.send) return;
    if (row.signed || row.voided_at || !row.client_email) return;
    const { data } = await getSupabaseClient().from("contracts").select("email_sent").eq("id", row.id).maybeSingle();
    if (data?.email_sent) return;
    const result = await sendDocumentEmail(row.id);
    if (!result.ok) console.error(`document delivery: signing email failed for ${row.id}:`, result.error);
  } catch (err) {
    console.error("document delivery failed (booking still confirmed):", err);
  }
}

export async function voidUnsignedDocuments(bookingId: string): Promise<void> {
  try {
    const supabase = getSupabaseClient();
    const nowIso = new Date().toISOString();

    // Booking-scoped documents only. A series document is linked to the
    // series' first booking by booking_id too, but carries series_id; it must
    // survive until no confirmed booking remains in the series (below).
    await supabase
      .from("contracts")
      .update({ voided_at: nowIso })
      .eq("booking_id", bookingId)
      .is("series_id", null)
      .eq("signed", false)
      .is("voided_at", null);

    const { data: booking } = await supabase.from("bookings").select("series_id").eq("id", bookingId).maybeSingle();
    const seriesId = booking?.series_id as string | null | undefined;
    if (!seriesId) return;

    const { data: remaining, error } = await supabase
      .from("bookings")
      .select("id")
      .eq("series_id", seriesId)
      .eq("status", "confirmed")
      .neq("id", bookingId)
      .limit(1);
    if (error) {
      console.error("document delivery: series check failed:", error);
      return;
    }
    if ((remaining ?? []).length > 0) return;
    await supabase
      .from("contracts")
      .update({ voided_at: nowIso })
      .eq("series_id", seriesId)
      .eq("signed", false)
      .is("voided_at", null);
  } catch (err) {
    console.error("document delivery: void failed:", err);
  }
}

export async function notifyDocumentSigned(contractId: string): Promise<void> {
  try {
    const supabase = getSupabaseClient();
    const { data: row, error } = await supabase
      .from("contracts")
      .select(
        "id, template_type, client_name, contract_text, signed_at, signer_ip, signer_user_agent, signature_png, form_schema, form_data, signer_role, booking_id, appointment_date",
      )
      .eq("id", contractId)
      .maybeSingle();
    if (error || !row) {
      console.error("notifyDocumentSigned: contract load failed:", error);
      return;
    }
    const schema = (row.form_schema as DocumentSchema | null) ?? getDocumentSchema(row.template_type);
    const form = row.form_data as SignedFormData | null;
    if (!schema || !form) {
      console.error(`notifyDocumentSigned: missing schema or form data for ${contractId}`);
      return;
    }
    const role = row.signer_role === "partner" ? "partner" : "primary";

    let sessionIso: string | null = row.appointment_date ?? null;
    let primaryName: string | null = null;
    if (row.booking_id) {
      const { data: booking } = await supabase
        .from("bookings")
        .select("start_time, end_time, client_name")
        .eq("id", row.booking_id)
        .maybeSingle();
      if (booking) {
        sessionIso = booking.start_time;
        primaryName = booking.client_name;
      }
      if (role === "partner") {
        const { data: primary } = await supabase
          .from("contracts")
          .select("client_name")
          .eq("booking_id", row.booking_id)
          .eq("signer_role", "primary")
          .is("voided_at", null)
          .limit(1);
        primaryName = (primary?.[0]?.client_name as string | undefined) ?? primaryName;
      }
    }
    const sessionDate = utcIsoToBusinessDate(sessionIso ?? row.signed_at ?? new Date().toISOString());

    const pdf = await renderSignedDocumentPdf({
      schema,
      contractText: row.contract_text,
      signerRole: role,
      form,
      signaturePng: row.signature_png ?? null,
      signedAt: row.signed_at ?? new Date().toISOString(),
      signerIp: row.signer_ip ?? null,
      signerUserAgent: row.signer_user_agent ?? null,
      contractId: row.id,
    });

    const result = await sendDocumentSignedEmails({
      clientEmail: form.email || null,
      signerName: row.client_name,
      title: schema.title,
      role,
      primaryName,
      sessionDate,
      summary: summarizeAnswers(schema, form.answers),
      pdf,
    });
    if (!result.client.ok) console.error("notifyDocumentSigned: client email failed:", result.client.error);
    if (!result.owner.ok) console.error("notifyDocumentSigned: owner email failed:", result.owner.error);
  } catch (err) {
    console.error("notifyDocumentSigned failed:", err);
  }
}
