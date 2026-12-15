import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { sendBookingPaymentConfirmedEmail, sendFreeBookingConfirmedEmail } from "@/lib/email";
import { withEmailRefs } from "@/lib/emailLog";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { id } = await params;

  const supabase = getSupabaseClient();
  const { data: booking, error } = await supabase
    .from("bookings")
    .select("*, appointment_types(name, duration_minutes)")
    .eq("id", id)
    .maybeSingle();
  if (error || !booking) {
    return Response.json({ error: "Booking not found." }, { status: 404 });
  }
  if (booking.status !== "confirmed") {
    return Response.json({ error: "Only confirmed bookings can be re-sent." }, { status: 409 });
  }
  if (!booking.client_email) {
    return Response.json({ error: "Add the client's email first." }, { status: 409 });
  }

  let result: { ok: true } | { ok: false; error: string };
  try {
    result = await withEmailRefs({ bookingId: booking.id }, () =>
      booking.amount_paid_cents || booking.discount_code
        ? sendBookingPaymentConfirmedEmail(booking)
        : sendFreeBookingConfirmedEmail(booking),
    );
  } catch (err) {
    console.error("Resend confirmation failed:", err);
    return Response.json({ ok: false, error: "Couldn't send the email." }, { status: 502 });
  }
  if (!result.ok) {
    console.error("Resend confirmation failed:", result.error);
    return Response.json({ ok: false, error: result.error }, { status: 502 });
  }
  return Response.json({ ok: true });
}
