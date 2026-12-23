import { withEmailRefs } from "@/lib/emailLog";
import { getSupabaseClient } from "@/lib/supabase";
import { SITE_URL } from "@/lib/seo";
import { fillTemplate } from "@/lib/contracts";
import { capitalizeName } from "@/lib/names";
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
import { oneRel } from "@/lib/relations";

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
  partner_name: string | null;
  partner_email: string | null;
  appointment_types: TypeForDoc | TypeForDoc[] | null;
};
type TypeForDoc = { name: string; booking_document: string | null; couples?: boolean | null };

async function loadBooking(bookingId: string): Promise<BookingForDoc | null> {
  const { data, error } = await getSupabaseClient()
    .from("bookings")
    .select("id, client_name, client_email, start_time, end_time, series_id, partner_name, partner_email, appointment_types(name, booking_document, couples)")
    .eq("id", bookingId)
    .maybeSingle();
  if (error || !data) {
    if (error) console.error("document delivery: booking load failed:", error);
    return null;
  }
  return data as unknown as BookingForDoc;
}

function typeOf(booking: BookingForDoc): TypeForDoc | null {
  return oneRel(booking.appointment_types);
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
  booking: BookingForDoc | null,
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
    sessionType: booking ? (typeOf(booking)?.name ?? "") : "",
    sessionDate: booking ? formatTimeRange(booking.start_time, booking.end_time) : "",
  });
  const { data, error } = await supabase
    .from("contracts")
    .insert({
      template_type: documentType,
      client_name: capitalizeName(signerName),
      client_email: signerEmail,
      contract_text: contractText,
      form_schema: schema,
      ...(booking ? {} : { inquiry: true }),
      booking_id: booking?.id ?? null,
      series_id: booking?.series_id ?? null,
      signer_role: role,
      appointment_date: booking?.start_time ?? null,
    })
    .select(ROW_COLUMNS)
    .single();
  if (error || !data) {
    return { ok: false, error: error?.message ?? "Insert failed.", code: error?.code };
  }
  return { ok: true, row: data as DocumentRow };
}

// How far back an inquiry release (sent before booking) can be picked up by a
// new booking from the same email.
const INQUIRY_ADOPT_DAYS = 365;

/** A PostgREST `ilike` pattern that matches `value` exactly, case-insensitive
 *  (escapes the LIKE wildcards \\ % _ and PostgREST's *). */
export function ilikeExact(value: string): string {
  return value.trim().replace(/[\\%_*]/g, (c) => `\\${c}`);
}

function nameTokens(name: string): string[] {
  return name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9\s'-]/g, "").split(/\s+/).filter(Boolean);
}

/** Whether two names plausibly belong to the same person: same first name,
 *  and the same last name when both include one ("Jane" ~ "Jane Doe", but not
 *  "Jane Doe" ~ "Jane Smith" or "John Doe"). Keeps a shared inbox from
 *  attaching one person's release to another's booking. */
export function sameSigner(a: string, b: string): boolean {
  const x = nameTokens(a);
  const y = nameTokens(b);
  if (x.length === 0 || y.length === 0 || x[0] !== y[0]) return false;
  if (x.length > 1 && y.length > 1 && x[x.length - 1] !== y[y.length - 1]) return false;
  return true;
}

/** Chooses the inquiry release a booking should adopt: same email (case-
 *  insensitive) and the same person by name; signed ones first, then the
 *  newest. Pure, for testing. */
export function pickInquiryDocument<T extends { client_email: string | null; client_name: string; signed: boolean; created_at: string }>(
  rows: T[],
  email: string,
  name: string,
): T | null {
  const target = email.trim().toLowerCase();
  const matches = rows.filter(
    (r) => (r.client_email ?? "").trim().toLowerCase() === target && sameSigner(r.client_name, name),
  );
  matches.sort((a, b) => Number(b.signed) - Number(a.signed) || b.created_at.localeCompare(a.created_at));
  return matches[0] ?? null;
}

/** Where a lead's release stands, from their (unvoided, primary) releases:
 *  only releases not yet booked, or booked for a session still ahead, count.
 *  `open` is the newest unsigned one (resend it rather than creating another);
 *  `signed` the newest signed one. Releases for past sessions are ignored, so
 *  a returning client can be sent a fresh one. Pure, for testing. */
export function leadReleaseState<
  T extends { client_email: string | null; signed: boolean; created_at: string; booking_id: string | null; appointment_date: string | null },
>(rows: T[], email: string, now: Date): { open: T | null; signed: T | null } {
  const target = email.trim().toLowerCase();
  const mine = rows
    .filter((r) => (r.client_email ?? "").trim().toLowerCase() === target)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  // Not booked yet, or booked for a session that hasn't happened.
  const current = (r: T) => !r.booking_id || !r.appointment_date || new Date(r.appointment_date) >= now;
  return {
    open: mine.find((r) => !r.signed && current(r)) ?? null,
    signed: mine.find((r) => r.signed && current(r)) ?? null,
  };
}

/** A release sent from Leads before the person booked becomes this booking's
 *  document instead of a second one being created. Only inquiry releases
 *  (contracts.inquiry) qualify — never ones made by hand in New contract. An
 *  unsigned one is marked unsent so the booking's session email goes out. */
async function adoptInquiryDocument(booking: BookingForDoc, documentType: string): Promise<DocumentRow | null> {
  if (!booking.client_email) return null;
  const supabase = getSupabaseClient();
  const since = new Date(Date.now() - INQUIRY_ADOPT_DAYS * 86_400_000).toISOString();
  const { data, error } = await supabase
    .from("contracts")
    .select(ROW_COLUMNS)
    .eq("template_type", documentType)
    .eq("signer_role", "primary")
    .eq("inquiry", true)
    .is("booking_id", null)
    .is("voided_at", null)
    .not("form_schema", "is", null)
    .ilike("client_email", ilikeExact(booking.client_email))
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) {
    console.error("document delivery: inquiry lookup failed:", error);
    return null;
  }
  const pick = pickInquiryDocument((data ?? []) as DocumentRow[], booking.client_email, booking.client_name);
  if (!pick) return null;
  const { data: updated, error: updateError } = await supabase
    .from("contracts")
    .update({
      booking_id: booking.id,
      series_id: booking.series_id,
      appointment_date: booking.start_time,
      // The inquiry email didn't mention this session; send the booking's.
      ...(pick.signed ? {} : { email_sent: false }),
    })
    .eq("id", pick.id)
    .is("booking_id", null)
    .select(ROW_COLUMNS)
    .maybeSingle();
  if (updateError) {
    // 23505: another request linked a document to this booking first.
    if (updateError.code !== "23505") console.error("document delivery: inquiry adopt failed:", updateError);
    return null;
  }
  return (updated as DocumentRow | null) ?? null;
}

/** A release for someone who hasn't booked yet (a lead / inquiry). It links
 *  to their booking automatically when they book with the same email. */
export async function createInquiryDocument(params: {
  documentType: string;
  signerName: string;
  signerEmail: string;
}): Promise<{ ok: true; row: DocumentRow } | { ok: false; error: string }> {
  const schema = getDocumentSchema(params.documentType);
  if (!schema) return { ok: false, error: "Unknown document type." };
  const result = await insertDocument(null, params.documentType, schema, "primary", params.signerName, params.signerEmail);
  if (!result.ok) return { ok: false, error: result.error };
  return result;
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

  const adopted = await adoptInquiryDocument(booking, documentType);
  if (adopted) return adopted;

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

export async function sendDocumentEmail(
  contractId: string,
  opts: { reminder?: boolean } = {},
): Promise<{ ok: true } | { ok: false; error: string }> {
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

    const result = await withEmailRefs({ contractId: row.id, bookingId: row.booking_id ?? null }, () => sendDocumentSigningEmail({
      to: toEmail,
      signerName: row.client_name,
      title: schema?.title ?? "Model release",
      url: `${SITE_URL}/sign/${row.id}`,
      // null = sent before booking (inquiry wording).
      sessionWhen: row.booking_id ? sessionWhen || "your upcoming session" : null,
      role,
      primaryName,
      reminder: opts.reminder,
    }));
    if (!result.ok) return result;
    // A reminder keeps the original "Sent" time on the document.
    if (opts.reminder) return { ok: true };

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

export async function deliverBookingDocument(
  bookingId: string,
  opts: { send: boolean; sendPartner?: boolean },
): Promise<void> {
  try {
    const row = await ensureBookingDocument(bookingId);
    if (row && opts.send && !row.signed && !row.voided_at && row.client_email) {
      const { data } = await getSupabaseClient().from("contracts").select("email_sent").eq("id", row.id).maybeSingle();
      if (!data?.email_sent) {
        const result = await sendDocumentEmail(row.id);
        if (!result.ok) console.error(`document delivery: signing email failed for ${row.id}:`, result.error);
      }
    }
    if (row) await deliverPartnerDocument(bookingId, { send: opts.sendPartner ?? opts.send });
  } catch (err) {
    console.error("document delivery failed (booking still confirmed):", err);
  }
}

/** Couples bookings: the partner named at booking gets their own copy of the
 *  same document. Idempotent: skipped when an active partner copy already
 *  exists (webhook retries, or the owner added the partner by hand). */
async function deliverPartnerDocument(bookingId: string, opts: { send: boolean }): Promise<void> {
  const booking = await loadBooking(bookingId);
  if (!booking || !typeOf(booking)?.couples || !booking.partner_name?.trim()) return;
  const filter = booking.series_id
    ? `booking_id.eq.${booking.id},series_id.eq.${booking.series_id}`
    : `booking_id.eq.${booking.id}`;
  const { data: existing, error } = await getSupabaseClient()
    .from("contracts")
    .select("id")
    .eq("signer_role", "partner")
    .is("voided_at", null)
    .or(filter)
    .limit(1);
  if (error) {
    console.error("document delivery: partner lookup failed:", error);
    return;
  }
  if ((existing ?? []).length > 0) return;
  const created = await createDocumentForBooking({
    bookingId,
    role: "partner",
    signerName: booking.partner_name,
    signerEmail: booking.partner_email?.trim() || null,
  });
  if (!created.ok) {
    console.error("document delivery: partner create failed:", created.error);
    return;
  }
  if (opts.send && created.row.client_email) {
    const sent = await sendDocumentEmail(created.row.id);
    if (!sent.ok) console.error(`document delivery: partner signing email failed for ${created.row.id}:`, sent.error);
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
        "id, template_type, client_name, contract_text, signed_at, signer_ip, signer_user_agent, signature_png, form_schema, form_data, signer_role, booking_id, appointment_date, inquiry",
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

    const result = await withEmailRefs({ contractId: row.id, bookingId: row.booking_id ?? null }, () => sendDocumentSignedEmails({
      clientEmail: form.email || null,
      signerName: row.client_name,
      title: schema.title,
      role,
      primaryName,
      sessionDate,
      hasSession: !(row.inquiry && !row.booking_id),
      summary: summarizeAnswers(schema, form.answers),
      pdf,
    }));
    if (!result.client.ok) console.error("notifyDocumentSigned: client email failed:", result.client.error);
    if (!result.owner.ok) console.error("notifyDocumentSigned: owner email failed:", result.owner.error);
  } catch (err) {
    console.error("notifyDocumentSigned failed:", err);
  }
}
