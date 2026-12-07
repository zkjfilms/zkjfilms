import { getSupabaseClient } from "@/lib/supabase";
import { peekRateLimit, recordRateLimitHit, getClientIp } from "@/lib/rateLimit";
import { snapshotSchema, summarizeAnswers, validateSubmission } from "@/lib/documents/schema";
import { notifyDocumentSigned } from "@/lib/documents/delivery";
import { utcIsoToBusinessDate } from "@/lib/scheduling";

// Public route — no admin auth here by design, this is what the client
// hits from the signing link. Integrity instead comes from: the contract
// must exist, must not already be signed (no re-signing/tampering once
// signed), and both fields are required before the row is updated.

type Payload = { signerName: string; agreed: boolean };

function parsePayload(body: unknown): Payload | null {
  if (typeof body !== "object" || body === null) return null;
  const { signerName, agreed } = body as Record<string, unknown>;

  if (typeof signerName !== "string" || typeof agreed !== "boolean") {
    return null;
  }

  const trimmed = signerName.trim();
  if (!trimmed || !agreed) return null;

  return { signerName: trimmed, agreed };
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  // Throttle every POST by IP, but only failed attempts consume budget so
  // several people signing on the same wifi aren't locked out.
  const ip = getClientIp(request);
  const limit = { ip, endpoint: "sign", maxHits: 20, windowMinutes: 10 };
  if (!(await peekRateLimit(limit)).allowed) {
    return Response.json({ error: "Too many requests. Please try again shortly." }, { status: 429 });
  }
  const fail = async (body: { error: string }, status: number) => {
    await recordRateLimitHit({ ip, endpoint: "sign" });
    return Response.json(body, { status });
  };

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }

  const supabase = getSupabaseClient();

  const { data: contract, error: lookupError } = await supabase
    .from("contracts")
    .select("id, signed, voided_at, template_type, form_schema")
    .eq("id", id)
    .maybeSingle();

  if (lookupError) {
    console.error("Supabase contract lookup failed:", lookupError);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }

  if (!contract) {
    return fail({ error: "Contract not found." }, 404);
  }

  if (contract.voided_at) {
    return fail({ error: "This document is no longer active. Please contact the studio." }, 409);
  }

  if (contract.signed) {
    return fail({ error: "This contract has already been signed." }, 409);
  }

  const schema = snapshotSchema(contract);
  if (schema) {
    const today = utcIsoToBusinessDate(new Date().toISOString());
    const result = validateSubmission(rawBody, schema, today);
    if (!result.ok) {
      return fail({ error: result.error }, 400);
    }
    const v = result.value;
    const signedAt = new Date().toISOString();
    const { data: row, error: signError } = await supabase
      .from("contracts")
      .update({
        signed: true,
        signed_at: signedAt,
        signer_name: v.printedName,
        signer_ip: ip,
        signer_user_agent: (request.headers.get("user-agent") ?? "").slice(0, 400),
        form_data: { answers: v.answers, printedName: v.printedName, dob: v.dob, email: v.email },
        signature_png: v.signaturePng,
      })
      // Guard against double-submits and signing a voided row.
      .eq("id", id)
      .eq("signed", false)
      .is("voided_at", null)
      .select("id")
      .maybeSingle();

    if (signError) {
      console.error("Failed to record signature:", signError);
      return Response.json({ error: "Failed to record signature." }, { status: 500 });
    }
    if (!row) {
      return fail({ error: "This document has already been signed or is no longer active." }, 409);
    }

    await notifyDocumentSigned(id);

    return Response.json({
      ok: true,
      signedAt,
      signerName: v.printedName,
      summary: summarizeAnswers(schema, v.answers),
    });
  }

  const payload = parsePayload(rawBody);
  if (!payload) {
    return fail({ error: "Please type your full legal name and confirm agreement." }, 400);
  }

  const { data: updated, error: updateError } = await supabase
    .from("contracts")
    .update({
      signed: true,
      signed_at: new Date().toISOString(),
      signer_name: payload.signerName,
      signer_ip: getClientIp(request),
    })
    // Re-check signed = false here too — closes the race between two
    // concurrent submissions both passing the lookup above before either
    // writes; only the first update can match this condition.
    .eq("id", id)
    .eq("signed", false)
    .is("voided_at", null)
    .select("signer_name, signed_at")
    .maybeSingle();

  if (updateError) {
    console.error("Failed to record signature:", updateError);
    return Response.json(
      { error: "Failed to record signature." },
      { status: 500 },
    );
  }

  if (!updated) {
    return Response.json(
      { error: "This contract has already been signed." },
      { status: 409 },
    );
  }

  return Response.json({ ok: true, contract: updated });
}
