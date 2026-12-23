import { requireAdmin } from "@/lib/adminAccess";
import { isUuid } from "@/lib/relations";
import { sendDueSessionReminders } from "@/lib/sessionReminders";
import { sendDuePartnerReminders } from "@/lib/releaseReminders";

// Admin "Send reminder now": sends the session reminder immediately, even
// if one already went out, plus a signing reminder to any partner whose copy
// is still unsigned. The email log records the result.
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { id } = await params;
  if (!isUuid(id)) return Response.json({ error: "Booking not found." }, { status: 404 });

  const result = await sendDueSessionReminders({ bookingId: id });
  let partners = { sent: 0, failed: 0 };
  try {
    partners = await sendDuePartnerReminders({ bookingId: id });
  } catch (err) {
    console.error("partner reminders (send now) failed:", err);
    partners = { sent: 0, failed: 1 };
  }
  if (result.sent === 1 || partners.sent > 0) {
    if (partners.failed > 0) {
      return Response.json({ error: "A partner's reminder failed to send. Check the email history." }, { status: 502 });
    }
    return Response.json({ ok: true, partnerReminders: partners.sent });
  }
  if (result.failed > 0 || partners.failed > 0) return Response.json({ error: "The reminder failed to send. Check the email history." }, { status: 502 });
  return Response.json(
    { error: "Nothing to send — the booking needs a client email and an upcoming, confirmed session." },
    { status: 409 },
  );
}
