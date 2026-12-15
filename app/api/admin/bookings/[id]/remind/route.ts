import { requireAdmin } from "@/lib/adminAccess";
import { isUuid } from "@/lib/relations";
import { sendDueSessionReminders } from "@/lib/sessionReminders";

// Admin "Send reminder now": sends the session reminder immediately, even
// if one already went out. The email log records the result.
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { id } = await params;
  if (!isUuid(id)) return Response.json({ error: "Booking not found." }, { status: 404 });

  const result = await sendDueSessionReminders({ bookingId: id });
  if (result.sent === 1) return Response.json({ ok: true });
  if (result.failed > 0) return Response.json({ error: "The reminder failed to send. Check the email history." }, { status: 502 });
  return Response.json(
    { error: "Nothing to send — the booking needs a client email and an upcoming, confirmed session." },
    { status: 409 },
  );
}
