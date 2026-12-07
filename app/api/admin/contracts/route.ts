import { requireAdmin } from "@/lib/adminAccess";
import { capitalizeName } from "@/lib/names";
import { getSupabaseClient } from "@/lib/supabase";
import { fillTemplate, formatTemplateType } from "@/lib/contracts";
import { EMAIL_REGEX } from "@/lib/scheduling";
import { getDocumentSchema, missingMarkers } from "@/lib/documents/schema";

type Payload = {
  templateType: string;
  clientName: string;
  clientEmail: string;
  sessionType: string;
  sessionDate: string;
  bookingId: string | null;
};

function parsePayload(body: unknown): Payload | null {
  if (typeof body !== "object" || body === null) return null;
  const { templateType, clientName, clientEmail, sessionType, sessionDate, bookingId } =
    body as Record<string, unknown>;
  if (
    bookingId !== undefined &&
    bookingId !== null &&
    bookingId !== "" &&
    (typeof bookingId !== "string" || !/^[0-9a-f-]{36}$/i.test(bookingId))
  ) {
    return null;
  }

  if (
    typeof templateType !== "string" ||
    typeof clientName !== "string" ||
    typeof clientEmail !== "string" ||
    typeof sessionType !== "string" ||
    typeof sessionDate !== "string"
  ) {
    return null;
  }

  const trimmed = {
    templateType: templateType.trim(),
    clientName: clientName.trim(),
    clientEmail: clientEmail.trim(),
    sessionType: sessionType.trim(),
    sessionDate: sessionDate.trim(),
    bookingId: typeof bookingId === "string" && bookingId ? bookingId : null,
  };

  if (
    !trimmed.templateType ||
    !trimmed.clientName ||
    !EMAIL_REGEX.test(trimmed.clientEmail)
  ) {
    return null;
  }

  return trimmed;
}

export async function POST(request: Request) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  const payload = parsePayload(rawBody);
  if (!payload) {
    return Response.json(
      { error: "Please fill out all fields with a valid email address." },
      { status: 400 },
    );
  }

  const supabase = getSupabaseClient();

  const { data: template, error: templateError } = await supabase
    .from("templates")
    .select("content")
    .eq("template_type", payload.templateType)
    .maybeSingle();

  if (templateError) {
    console.error("Failed to load template:", templateError);
    return Response.json(
      { error: "Failed to load template." },
      { status: 500 },
    );
  }

  if (!template) {
    return Response.json({ error: "Template not found." }, { status: 404 });
  }

  // A contract's text is frozen at creation time (see the comment below),
  // so this is the last point where a still-unedited template can be
  // caught — after this, the placeholder text would be baked into a real
  // contract and reachable via its /sign/[id] link.
  if (template.content.includes("PLACEHOLDER TEXT")) {
    return Response.json(
      {
        error: `The "${formatTemplateType(payload.templateType)}" template still contains placeholder legal text. Edit it in Templates before creating a contract.`,
      },
      { status: 400 },
    );
  }

  const schema = getDocumentSchema(payload.templateType);
  if (schema) {
    const missing = missingMarkers(template.content, schema);
    if (missing.length > 0) {
      return Response.json(
        { error: `The template is missing fields: ${missing.map((id) => `{{field:${id}}}`).join(", ")}. Fix it in Templates first.` },
        { status: 400 },
      );
    }
  }

  // Snapshotted into contract_text at creation time — later edits to the
  // template row never change this already-created contract.
  const contractText = fillTemplate(template.content, {
    clientName: payload.clientName,
    clientEmail: payload.clientEmail,
    sessionType: payload.sessionType,
    sessionDate: payload.sessionDate,
  });

  // One active primary document per booking (the release slot). If that's
  // taken (e.g. the booking's model release), the contract is still made,
  // just not attached to the booking.
  let linkBookingId = payload.bookingId;
  let linkNote: string | null = null;
  if (linkBookingId) {
    const { data: taken, error: takenError } = await supabase
      .from("contracts")
      .select("id")
      .eq("booking_id", linkBookingId)
      .eq("signer_role", "primary")
      .is("voided_at", null)
      .limit(1);
    if (takenError) console.error("Contract booking-slot check failed:", takenError);
    if ((taken ?? []).length > 0) {
      linkBookingId = null;
      linkNote = "That booking already has an active document, so this contract isn't attached to it — it's listed under Contracts.";
    }
  }

  const { data: contract, error: insertError } = await supabase
    .from("contracts")
    .insert({
      template_type: payload.templateType,
      client_name: capitalizeName(payload.clientName),
      client_email: payload.clientEmail,
      contract_text: contractText,
      ...(linkBookingId ? { booking_id: linkBookingId } : {}),
      ...(schema ? { form_schema: schema } : {}),
    })
    .select()
    .single();

  if (insertError?.code === "23505" && linkBookingId) {
    return Response.json(
      { error: "That booking already has an active document. Void it on the booking page first, or leave Booking unlinked." },
      { status: 409 },
    );
  }
  if (insertError?.code === "23503") {
    return Response.json({ error: "That booking no longer exists." }, { status: 400 });
  }
  if (insertError) {
    console.error("Failed to create contract:", insertError);
    return Response.json(
      { error: "Failed to create contract." },
      { status: 500 },
    );
  }

  return Response.json({ ok: true, contract, note: linkNote });
}
