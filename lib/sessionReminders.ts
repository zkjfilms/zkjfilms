import { getSupabaseClient } from "@/lib/supabase";
import { fillTemplate } from "@/lib/contracts";
import { sendSessionReminderEmail } from "@/lib/email";
import { BUSINESS_TIME_ZONE } from "@/lib/scheduling";
import { SITE_URL } from "@/lib/seo";
import { oneRel } from "@/lib/relations";
import { withEmailRefs } from "@/lib/emailLog";

type UnsignedDoc = { id: string; booking_id: string | null; series_id: string | null; signer_role: string; created_at: string };

type AppointmentTypeInfo = { name: string; uses_boudoir_reminder: boolean; booking_document: string | null };

type DueBooking = {
  id: string;
  series_id: string | null;
  client_name: string;
  client_email: string;
  start_time: string;
  // postgrest-js can't infer embed cardinality without a generated schema
  // (this project has none — see lib/supabase.ts), so it always types an
  // embedded relation as an array; same shape/unwrap pattern as
  // app/admin/clients/page.tsx's `appointment_types` field.
  appointment_types: AppointmentTypeInfo | AppointmentTypeInfo[] | null;
};

function appointmentType(booking: DueBooking): AppointmentTypeInfo | null {
  return oneRel(booking.appointment_types);
}

function formatSessionDate(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    timeZone: BUSINESS_TIME_ZONE,
    weekday: "long",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

// Called by the send-session-reminders cron
// (app/api/cron/send-session-reminders/route.ts) — see that route for
// auth. Threshold query, not a narrow window: any run that crosses the
// 2-day-before mark catches a booking, so hourly cron granularity is
// safely sufficient and a booking can never fall between two runs
// unreminded. reminder_sent_at is the only dedup mechanism; canceled
// bookings are excluded by status = 'confirmed', and rescheduled
// bookings are handled for free because reschedule_booking (see
// supabase/schema.sql) cancels the old row and inserts a brand-new one
// with reminder_sent_at unset.
// With `bookingId` (admin "Send reminder now"), sends that one booking's
// reminder immediately, even if one already went out or it isn't due yet.
export async function sendDueSessionReminders(
  options: { bookingId?: string } = {},
): Promise<{ sent: number; failed: number }> {
  const supabase = getSupabaseClient();

  let query = supabase
    .from("bookings")
    .select("id, series_id, client_name, client_email, start_time, appointment_types(name, uses_boudoir_reminder, booking_document)")
    .eq("status", "confirmed")
    // Admin-booked clients may have no email — nothing to remind.
    .not("client_email", "is", null)
    .gt("start_time", new Date().toISOString());
  query = options.bookingId
    ? query.eq("id", options.bookingId)
    : query.is("reminder_sent_at", null).lte("start_time", new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString());
  const { data: bookings, error } = await query;

  if (error) {
    console.error("Failed to query due session reminders:", error);
    return { sent: 0, failed: 0 };
  }

  // One query for every active, unsigned document on the due bookings
  // (linked by booking_id, or by the booking's series_id).
  const due = (bookings ?? []) as DueBooking[];
  let unsignedDocs: UnsignedDoc[] = [];
  if (due.length > 0) {
    const ids = due.map((b) => b.id);
    const seriesIds = [...new Set(due.map((b) => b.series_id).filter((s): s is string => !!s))];
    const filter = [`booking_id.in.(${ids.join(",")})`, ...(seriesIds.length ? [`series_id.in.(${seriesIds.join(",")})`] : [])].join(",");
    const { data: docs, error: docsError } = await supabase
      .from("contracts")
      .select("id, booking_id, series_id, signer_role, created_at")
      .eq("signed", false)
      .is("voided_at", null)
      .not("client_email", "is", null)
      .or(filter)
      .order("created_at", { ascending: true });
    if (docsError) console.error("Failed to query unsigned documents for reminders:", docsError);
    else unsignedDocs = (docs ?? []) as UnsignedDoc[];
  }

  let sent = 0;
  let failed = 0;

  for (const booking of due) {
    try {
      const apptType = appointmentType(booking);
      const sessionType = apptType?.name ?? "photography";
      const templateType = apptType?.uses_boudoir_reminder
        ? "session_reminder_boudoir"
        : "session_reminder";

      const { data: template, error: templateError } = await supabase
        .from("templates")
        .select("content")
        .eq("template_type", templateType)
        .maybeSingle();

      if (templateError || !template) {
        console.error(`Failed to load ${templateType} template:`, templateError);
        failed += 1;
        continue;
      }

      const bodyText = fillTemplate(template.content, {
        clientName: booking.client_name,
        clientEmail: booking.client_email,
        sessionType,
        sessionDate: formatSessionDate(booking.start_time),
      });

      const mine = unsignedDocs.filter(
        (d) => d.booking_id === booking.id || (booking.series_id !== null && d.series_id === booking.series_id),
      );
      // Hard rule: a type without a booking document never gets a signing
      // link, and only the primary signer's own document is ever linked
      // (never a partner's prefilled link).
      const doc = apptType?.booking_document ? mine.find((d) => d.signer_role === "primary") : undefined;

      const result = await withEmailRefs({ bookingId: booking.id }, () =>
        sendSessionReminderEmail({
          clientEmail: booking.client_email,
          sessionType,
          bodyText,
          documentUrl: doc ? `${SITE_URL}/sign/${doc.id}` : null,
        }),
      );

      if (!result.ok) {
        console.error(`Failed to send session reminder for booking ${booking.id}:`, result.error);
        failed += 1;
        continue;
      }

      const { error: updateError } = await supabase
        .from("bookings")
        .update({ reminder_sent_at: new Date().toISOString() })
        .eq("id", booking.id);

      if (updateError) {
        // Send already succeeded — this is pure bookkeeping. Log and
        // move on rather than treating the whole booking as failed.
        console.error(`Sent reminder but failed to mark booking ${booking.id} as reminded:`, updateError);
      }

      sent += 1;
    } catch (err) {
      console.error(`Unexpected error processing booking ${booking.id}:`, err);
      failed += 1;
    }
  }

  return { sent, failed };
}
