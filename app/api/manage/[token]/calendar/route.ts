import { getSupabaseClient } from "@/lib/supabase";
import { buildIcs, bookingEventUid } from "@/lib/ics";
import { BUSINESS, SITE_URL, STUDIO_ADDRESS } from "@/lib/seo";

// "Add to calendar" on the client's booking page: the same event (same UID)
// as the confirmation email's invite, so adding it twice updates rather
// than duplicates.
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const supabase = getSupabaseClient();
  const { data: booking, error } = await supabase
    .from("bookings")
    .select("booking_token, start_time, end_time, appointment_types(name)")
    .eq("booking_token", token)
    .eq("status", "confirmed")
    .maybeSingle();
  if (error) console.error("Calendar file lookup failed:", error);
  if (!booking) return new Response("Booking not found.", { status: 404 });

  const rel = booking.appointment_types as { name: string } | { name: string }[] | null;
  const typeName = (Array.isArray(rel) ? rel[0]?.name : rel?.name) ?? "Session";
  const manageUrl = `${SITE_URL}/manage/${booking.booking_token}`;
  const ics = buildIcs([
    {
      uid: bookingEventUid(booking.booking_token),
      startIso: booking.start_time,
      endIso: booking.end_time,
      title: `${typeName} with ${BUSINESS.name}`,
      location: STUDIO_ADDRESS,
      description: `Need to reschedule or cancel? ${manageUrl}`,
      url: manageUrl,
    },
  ]);
  return new Response(ics, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="session.ics"',
      "Cache-Control": "private, no-store",
    },
  });
}
