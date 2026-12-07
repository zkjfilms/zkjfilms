import { requireAdmin } from "@/lib/adminAccess";
import { capitalizeName } from "@/lib/names";
import { isUuid } from "@/lib/adminBooking";
import { EMAIL_REGEX } from "@/lib/scheduling";
import {
  createDocumentForBooking,
  ensureBookingDocument,
  sendDocumentEmail,
} from "@/lib/documents/delivery";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { id } = await params;
  if (!isUuid(id)) return Response.json({ error: "Booking not found." }, { status: 404 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid request body." }, { status: 400 });
  }
  const { action, name, email } = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;

  if (action === "send") {
    const row = await ensureBookingDocument(id);
    if (!row) {
      return Response.json({ error: "This booking's type doesn't use a document" }, { status: 409 });
    }
    if (row.signed) return Response.json({ error: "This document is already signed." }, { status: 409 });
    if (!row.client_email) {
      // Created, but nobody to email: the owner copies the signing link.
      return Response.json({ ok: true, documentId: row.id, emailed: false });
    }
    const sent = await sendDocumentEmail(row.id);
    if (!sent.ok) {
      console.error("admin documents: send failed:", sent.error);
      return Response.json({ error: "Failed to send email." }, { status: 502 });
    }
    return Response.json({ ok: true, documentId: row.id, emailed: true });
  }

  if (action === "partner") {
    const signerName = typeof name === "string" ? capitalizeName(name) : "";
    if (!signerName) return Response.json({ error: "Name is required." }, { status: 400 });
    const signerEmail = typeof email === "string" && email.trim() ? email.trim() : null;
    if (signerEmail && !EMAIL_REGEX.test(signerEmail)) {
      return Response.json({ error: "Enter a valid email address." }, { status: 400 });
    }
    const created = await createDocumentForBooking({
      bookingId: id,
      role: "partner",
      signerName,
      signerEmail,
    });
    if (!created.ok) return Response.json({ error: created.error }, { status: 409 });
    let emailed = false;
    if (signerEmail) {
      const sent = await sendDocumentEmail(created.row.id);
      if (sent.ok) emailed = true;
      else console.error("admin documents: partner send failed:", sent.error);
    }
    return Response.json({ ok: true, documentId: created.row.id, emailed });
  }

  return Response.json({ error: "Invalid request." }, { status: 400 });
}
