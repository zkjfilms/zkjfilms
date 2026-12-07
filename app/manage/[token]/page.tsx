import type { Metadata } from "next";
import { getSupabaseClient } from "@/lib/supabase";
import ManageBooking from "./ManageBooking";
import { formatTemplateType } from "@/lib/contracts";
import { getFaqItems } from "@/lib/faq";
import { STUDIO_ADDRESS } from "@/lib/seo";
import { formatBusinessDateTime } from "@/lib/format";

export function generateMetadata(): Metadata {
  return { title: "Manage Your Booking", robots: { index: false, follow: false } };
}

function NotFound() {
  return (
    <div className="mx-auto flex min-h-[70vh] w-full max-w-md flex-col items-center justify-center px-6 py-24 text-center sm:px-10">
      <p className="mb-3 text-xs uppercase tracking-[0.3em] text-muted">Booking</p>
      <h1 className="font-serif text-3xl italic text-foreground sm:text-4xl">Not found</h1>
      <p className="mt-4 text-muted">
        This link doesn&rsquo;t match an active booking. It may already have been rescheduled or
        cancelled — contact us if you need help.
      </p>
    </div>
  );
}

function Finalizing({ token, attempt }: { token: string; attempt: number }) {
  const giveUp = attempt >= 30; // ~2 minutes of 4-second checks
  return (
    <>
    {/* Re-checks every few seconds until the payment webhook confirms. */}
    {!giveUp && (
      <meta httpEquiv="refresh" content={`4;url=/manage/${token}?booked=1&check=${attempt + 1}`} />
    )}
    <div className="mx-auto flex min-h-[70vh] w-full max-w-md flex-col items-center justify-center px-6 py-24 text-center sm:px-10">
      <p className="mb-3 text-xs uppercase tracking-[0.3em] text-muted">Booking</p>
      <h1 className="font-serif text-3xl italic text-foreground sm:text-4xl">Finalizing…</h1>
      <p className="mt-4 text-muted">
        {giveUp
          ? "This is taking longer than usual. Your confirmation email will arrive once payment clears — if it hasn't within an hour, please reply to us or use the contact page."
          : "We’re confirming your payment. This usually takes a few seconds — this page updates on its own."}
      </p>
    </div>
    </>
  );
}

// Date.now() has to stay inside this plain helper, not the component body
// — same purity rule as app/admin/galleries/page.tsx and lib/gallery.ts.
function isWithinNoticeWindow(startTime: string, noticeHours: number): boolean {
  const hoursUntil = (new Date(startTime).getTime() - Date.now()) / (1000 * 60 * 60);
  return hoursUntil >= noticeHours;
}

function cutoffIso(startTime: string, noticeHours: number): string {
  return new Date(new Date(startTime).getTime() - noticeHours * 60 * 60 * 1000).toISOString();
}

export default async function ManagePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token } = await params;
  const sp = await searchParams;
  const justBooked = sp.booked === "1";
  const attempt = Math.min(Number(typeof sp.check === "string" ? sp.check : 0) || 0, 99);
  const supabase = getSupabaseClient();

  const { data: booking, error } = await supabase
    .from("bookings")
    // Only what the client's page shows. This row is serialized into the
    // page sent to the browser, so never select("*") here — internal
    // notes, payment and calendar ids must stay server-side.
    .select(
      "id, booking_token, appointment_type_id, series_id, start_time, end_time, notes, status, appointment_types(name, duration_minutes)",
    )
    .eq("booking_token", token)
    .in("status", ["confirmed", "pending"])
    .maybeSingle();

  if (error) {
    console.error("Failed to load booking for /manage:", error);
  }
  if (!booking) return <NotFound />;
  if (booking.status === "pending") return <Finalizing token={booking.booking_token} attempt={attempt} />;

  const { data: limits } = await supabase.from("scheduling_limits").select("cancel_reschedule_notice_hours").single();
  const noticeHours = limits?.cancel_reschedule_notice_hours ?? 24;
  const withinWindow = isWithinNoticeWindow(booking.start_time, noticeHours);

  // Release/document status, so the client sees whether anything is
  // still waiting on them. Only id and signed state reach the browser.
  const { data: docs, error: docsError } = await supabase
    .from("contracts")
    .select("id, signed, template_type")
    .or(
      booking.series_id
        ? `booking_id.eq.${booking.id},series_id.eq.${booking.series_id}`
        : `booking_id.eq.${booking.id}`,
    )
    .eq("signer_role", "primary")
    .is("voided_at", null)
    .order("created_at", { ascending: false })
    .limit(1);
  if (docsError) console.error("Manage page document lookup failed:", docsError);
  const doc = docs?.[0] ?? null;

  let prepText: string | null = null;
  let arrivalText: string | null = null;
  try {
    const faq = await getFaqItems();
    prepText = faq.find((f) => f.id === "what-to-wear")?.answer ?? null;
    arrivalText = faq.find((f) => f.id === "location-parking")?.answer ?? null;
  } catch (err) {
    console.error("Manage page FAQ lookup failed:", err);
  }

  const appointmentType = Array.isArray(booking.appointment_types)
    ? (booking.appointment_types[0] ?? null)
    : booking.appointment_types;
  return (
    <ManageBooking
      booking={{
        id: booking.id,
        booking_token: booking.booking_token,
        appointment_type_id: booking.appointment_type_id,
        start_time: booking.start_time,
        end_time: booking.end_time,
        notes: booking.notes,
        appointment_types: appointmentType
          ? { name: appointmentType.name, duration_minutes: appointmentType.duration_minutes }
          : null,
      }}
      withinWindow={withinWindow}
      justBooked={justBooked}
      changeCutoff={formatBusinessDateTime(cutoffIso(booking.start_time, noticeHours))}
      noticeHours={noticeHours}
      studioAddress={STUDIO_ADDRESS}
      prepText={prepText}
      arrivalText={arrivalText}
      release={
        doc
          ? { signUrl: `/sign/${doc.id}`, signed: Boolean(doc.signed), label: formatTemplateType(doc.template_type) }
          : null
      }
    />
  );
}
