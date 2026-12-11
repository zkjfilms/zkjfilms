"use client";

import { useState } from "react";
import { formatTimeRange } from "@/lib/format";
import { BUSINESS } from "@/lib/seo";
import BookingCalendar from "@/app/book/BookingCalendar";
import SlotList, { type Slot } from "@/app/book/SlotList";

// 2026-12-11T15:00:00.000Z -> 20261211T150000Z
function toGoogleDate(iso: string): string {
  return new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

const LINK_BUTTON =
  "inline-block border border-border px-4 py-2 text-xs uppercase tracking-[0.15em] text-foreground transition-colors hover:border-accent hover:text-accent";

type Booking = {
  id: string;
  booking_token: string;
  appointment_type_id: string;
  start_time: string;
  end_time: string;
  notes: string | null;
  appointment_types: {
    name: string;
    duration_minutes: number;
  } | null;
};

export default function ManageBooking({
  booking,
  withinWindow,
  justBooked = false,
  changeCutoff,
  noticeHours,
  studioAddress,
  prepText = null,
  arrivalText = null,
  release = null,
}: {
  booking: Booking;
  withinWindow: boolean;
  justBooked?: boolean;
  changeCutoff: string;
  noticeHours: number;
  studioAddress: string;
  prepText?: string | null;
  arrivalText?: string | null;
  release?: { signUrl: string; signed: boolean; label: string } | null;
}) {
  const typeName = booking.appointment_types?.name ?? "Session";
  const googleCalendarUrl = `https://calendar.google.com/calendar/render?${new URLSearchParams({
    action: "TEMPLATE",
    text: `${typeName} with ${BUSINESS.name}`,
    dates: `${toGoogleDate(booking.start_time)}/${toGoogleDate(booking.end_time)}`,
    location: studioAddress,
  }).toString()}`;
  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(studioAddress)}`;
  const [canceled, setCanceled] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  // Canceling is irreversible — the refund is issued and the slot released
  // immediately — so the button reveals an explicit confirm/back-out pair
  // rather than firing on the first click. Two-click rather than
  // window.confirm() because nothing else in this codebase uses native
  // browser dialogs.
  const [confirmingCancel, setConfirmingCancel] = useState(false);

  // Reschedule stays within the booking's existing appointment type (no
  // type picker), so this only needs a date -> slot flow, same shape as
  // BookingFlow's later steps but scoped to one type from the start.
  const [rescheduling, setRescheduling] = useState(false);
  const [rescheduleDate, setRescheduleDate] = useState<string | null>(null);
  const [reschedulingSubmit, setReschedulingSubmit] = useState(false);
  const [rescheduleError, setRescheduleError] = useState<string | null>(null);

  function startCancel() {
    setConfirmingCancel(true);
    setCancelError(null);
  }

  function abortCancel() {
    setConfirmingCancel(false);
    setCancelError(null);
  }

  function startReschedule() {
    setRescheduling(true);
    setRescheduleDate(null);
    setRescheduleError(null);
  }

  function cancelReschedule() {
    setRescheduling(false);
    setRescheduleDate(null);
    setRescheduleError(null);
  }

  function changeRescheduleDate() {
    setRescheduleDate(null);
    setRescheduleError(null);
  }

  async function handleSelectRescheduleSlot(slot: Slot) {
    setReschedulingSubmit(true);
    setRescheduleError(null);
    try {
      const response = await fetch(`/api/manage/${booking.booking_token}/reschedule`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: rescheduleDate, startTime: slot.startTime }),
      });
      const data = await response.json();
      if (!response.ok) {
        setRescheduleError(data.error ?? "Something went wrong.");
        return;
      }
      // The token is unchanged, so /manage/[token] now shows the new time.
      window.location.reload();
    } catch {
      setRescheduleError("Something went wrong. Please try again.");
    } finally {
      setReschedulingSubmit(false);
    }
  }

  async function handleCancel() {
    setCanceling(true);
    setCancelError(null);
    try {
      const response = await fetch(`/api/manage/${booking.booking_token}/cancel`, {
        method: "POST",
      });
      const data = await response.json();
      if (!response.ok) {
        setCancelError(data.error ?? "Something went wrong.");
        return;
      }
      setCanceled(true);
    } catch {
      setCancelError("Something went wrong. Please try again.");
    } finally {
      setCanceling(false);
    }
  }

  if (canceled) {
    return (
      <div className="mx-auto w-full max-w-2xl px-6 py-20 sm:px-10">
        <header className="mb-12 text-center">
          <p className="mb-3 text-xs uppercase tracking-[0.3em] text-muted">Manage Booking</p>
          <h1 className="font-serif text-4xl italic leading-tight text-foreground sm:text-5xl">
            Booking <span className="text-accent">canceled</span>.
          </h1>
        </header>
        <div className="border border-border p-6 text-center">
          <p className="text-sm text-foreground">Your booking has been canceled.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-2xl px-6 py-20 sm:px-10">
      <header className="mb-12 text-center">
        <p className="mb-3 text-xs uppercase tracking-[0.3em] text-muted">
          {justBooked ? "Booked" : "Manage Booking"}
        </p>
        <h1 className="font-serif text-4xl italic leading-tight text-foreground sm:text-5xl">
          {justBooked ? (
            <>
              You&rsquo;re all <span className="text-accent">set</span>.
            </>
          ) : (
            <>
              Your <span className="text-accent">session</span>.
            </>
          )}
        </h1>
        {justBooked && (
          <p className="mt-4 text-sm text-muted">
            A confirmation is on its way to your inbox. Bookmark this page — it&rsquo;s where you
            can reschedule or cancel.
          </p>
        )}
      </header>

      <div className="space-y-10">
        <div className="border border-border p-6">
          <p className="text-xs uppercase tracking-[0.3em] text-muted">Current appointment</p>
          <p className="mt-2 text-lg text-foreground">
            {booking.appointment_types?.name ?? "Appointment"} —{" "}
            {formatTimeRange(booking.start_time, booking.end_time)}
          </p>
          <p className="mt-1 text-sm text-muted">{studioAddress}</p>
          {booking.notes && (
            <p className="mt-4 text-sm text-muted">
              <span className="uppercase tracking-[0.2em]">Notes:</span> {booking.notes}
            </p>
          )}
          <div className="mt-5 flex flex-wrap gap-3">
            <a href={`/api/manage/${booking.booking_token}/calendar`} className={LINK_BUTTON}>
              Add to calendar
            </a>
            <a href={googleCalendarUrl} target="_blank" rel="noopener noreferrer" className={LINK_BUTTON}>
              Google Calendar
            </a>
            <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className={LINK_BUTTON}>
              Directions
            </a>
          </div>
        </div>

        {release && (
          <div className="border border-border p-6">
            <p className="text-xs uppercase tracking-[0.3em] text-muted">{release.label}</p>
            {release.signed ? (
              <p className="mt-2 text-sm text-foreground">Signed — you&rsquo;re all set. Thank you!</p>
            ) : (
              <>
                <p className="mt-2 text-sm text-foreground">
                  Please review and sign before your session.
                </p>
                <a href={release.signUrl} className={`${LINK_BUTTON} mt-4`}>
                  Review &amp; sign
                </a>
              </>
            )}
          </div>
        )}

        {(prepText || arrivalText) && (
          <div className="space-y-4 border border-border p-6">
            <p className="text-xs uppercase tracking-[0.3em] text-muted">Before your session</p>
            {prepText && (
              <div>
                <p className="text-sm text-foreground">What to wear &amp; bring</p>
                <p className="mt-1 text-sm leading-relaxed text-muted">{prepText}</p>
              </div>
            )}
            {arrivalText && (
              <div>
                <p className="text-sm text-foreground">Getting here</p>
                <p className="mt-1 text-sm leading-relaxed text-muted">{arrivalText}</p>
              </div>
            )}
            <a href="/faq" className="inline-block text-xs uppercase tracking-[0.15em] text-accent underline-offset-4 hover:underline">
              More questions →
            </a>
          </div>
        )}

        {withinWindow ? rescheduling ? (
          <div className="space-y-6 border border-border p-6">
            <div className="flex items-center justify-between gap-4">
              <p className="text-xs uppercase tracking-[0.3em] text-muted">
                {rescheduleDate ? "Pick a new time" : "Pick a new date"}
              </p>
              <button type="button" onClick={cancelReschedule} className="text-xs uppercase tracking-[0.15em] text-muted underline-offset-4 transition-colors hover:text-foreground hover:underline">
                Cancel
              </button>
            </div>

            {rescheduleDate && (
              <div className="flex items-center justify-between gap-4 border border-border px-4 py-3">
                <span className="text-sm text-foreground">{rescheduleDate}</span>
                <button type="button" onClick={changeRescheduleDate} className="text-xs uppercase tracking-[0.15em] text-muted underline-offset-4 transition-colors hover:text-foreground hover:underline">
                  Change
                </button>
              </div>
            )}

            {!rescheduleDate ? (
              <BookingCalendar
                appointmentTypeId={booking.appointment_type_id}
                onSelectDate={setRescheduleDate}
              />
            ) : (
              <SlotList
                appointmentTypeId={booking.appointment_type_id}
                date={rescheduleDate}
                onSelectSlot={handleSelectRescheduleSlot}
              />
            )}

            {reschedulingSubmit && <p className="text-xs text-muted">Rescheduling…</p>}
            {rescheduleError && <p className="text-xs text-red-700">{rescheduleError}</p>}
          </div>
        ) : confirmingCancel ? (
          <div className="space-y-4 border border-border p-6">
            <p className="text-sm text-foreground">
              Cancel this booking? Your session time is released and your payment is
              refunded, minus the card processing fee. This can&rsquo;t be undone.
            </p>
            <div className="flex flex-wrap gap-4">
              <button
                type="button"
                onClick={handleCancel}
                disabled={canceling}
                className="border border-foreground px-6 py-3 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background disabled:cursor-not-allowed disabled:opacity-50"
              >
                {canceling ? "Canceling…" : "Yes, cancel booking"}
              </button>
              <button
                type="button"
                onClick={abortCancel}
                disabled={canceling}
                className="border border-border px-6 py-3 text-xs uppercase tracking-[0.2em] text-muted transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
              >
                Never mind
              </button>
            </div>
            {cancelError && <p className="text-xs text-red-700">{cancelError}</p>}
          </div>
        ) : (
          <div className="space-y-3">
          <p className="text-xs text-muted">
            You can reschedule or cancel online until {changeCutoff} ({noticeHours} hours before
            your session).
          </p>
          <div className="flex flex-wrap gap-4">
            <button
              type="button"
              onClick={startReschedule}
              className="border border-foreground px-6 py-3 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background"
            >
              Reschedule
            </button>
            <button
              type="button"
              onClick={startCancel}
              className="border border-border px-6 py-3 text-xs uppercase tracking-[0.2em] text-muted transition-colors hover:text-foreground"
            >
              Cancel
            </button>
          </div>
          </div>
        ) : (
          <div className="border border-border p-6 text-center">
            <p className="text-sm text-foreground">
              This booking is inside our cancellation window — please contact us directly to
              make changes.
            </p>
            <div className="mt-4 flex flex-col items-center gap-2 text-sm">
              <a href={`mailto:${BUSINESS.email}`} className="text-accent hover:underline">
                {BUSINESS.email}
              </a>
              {BUSINESS.telephone && (
                <a href={`tel:${BUSINESS.telephone}`} className="text-accent hover:underline">
                  {BUSINESS.telephone}
                </a>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
