"use client";

import { useState, type FormEvent } from "react";
import { capitalizeName } from "@/lib/names";
import { useRouter } from "next/navigation";
import type { AdminBookingUpdate } from "@/lib/adminBooking";
import {
  addMinutesToTime,
  utcIsoToBusinessDate,
  utcIsoToBusinessTime,
} from "@/lib/scheduling";
import ClashWarnings, { type DateWarnings } from "../new/ClashWarnings";
import { BUTTON, FIELD, LABEL, LINK_BUTTON, type DetailBooking, type TypeOption } from "./shared";

export default function EditBookingForm({
  booking,
  types,
  onClose,
}: {
  booking: DetailBooking;
  types: TypeOption[];
  onClose: () => void;
}) {
  const router = useRouter();
  const init = {
    name: booking.client_name,
    email: booking.client_email ?? "",
    phone: booking.client_phone ?? "",
    typeId: booking.appointment_type_id,
    date: utcIsoToBusinessDate(booking.start_time),
    start: utcIsoToBusinessTime(booking.start_time),
    end: utcIsoToBusinessTime(booking.end_time),
    notes: booking.notes ?? "",
    internalNotes: booking.internal_notes ?? "",
  };

  const [name, setName] = useState(init.name);
  const [email, setEmail] = useState(init.email);
  const [phone, setPhone] = useState(init.phone);
  const [typeId, setTypeId] = useState(init.typeId);
  const [date, setDate] = useState(init.date);
  const [start, setStart] = useState(init.start);
  const [end, setEnd] = useState(init.end);
  const [notes, setNotes] = useState(init.notes);
  const [internalNotes, setInternalNotes] = useState(init.internalNotes);
  const [sendEmail, setSendEmail] = useState(true);

  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [warnings, setWarnings] = useState<DateWarnings[] | null>(null);

  const timeChanged = date !== init.date || start !== init.start || end !== init.end;

  // Any time edit invalidates a shown warning so "Book anyway" can't apply
  // to a time that wasn't checked.
  function editTime(next: { date?: string; start?: string; end?: string; typeId?: string }) {
    setWarnings(null);
    const nextStart = next.start ?? start;
    const nextTypeId = next.typeId ?? typeId;
    if (next.date !== undefined) setDate(next.date);
    if (next.start !== undefined) setStart(next.start);
    if (next.typeId !== undefined) setTypeId(next.typeId);
    if (next.end !== undefined) {
      setEnd(next.end);
    } else if (next.start !== undefined || next.typeId !== undefined) {
      const t = types.find((x) => x.id === nextTypeId);
      if (t && nextStart) setEnd(addMinutesToTime(nextStart, t.duration_minutes));
    }
  }

  async function submit(force: boolean) {
    setError("");
    const body: Partial<AdminBookingUpdate> & { sendEmail: boolean; force: boolean } = {
      sendEmail: timeChanged && sendEmail && email.trim().length > 0,
      force,
    };
    if (name.trim() !== init.name) body.clientName = name.trim();
    if (email.trim() !== init.email) body.clientEmail = email.trim() || null;
    if (phone.trim() !== init.phone) body.clientPhone = phone.trim() || null;
    if (typeId !== init.typeId) body.appointmentTypeId = typeId;
    if (timeChanged) body.time = { date, startTime: start, endTime: end };
    if (notes.trim() !== init.notes) body.notes = notes.trim() || null;
    if (internalNotes.trim() !== init.internalNotes)
      body.internalNotes = internalNotes.trim() || null;

    if (Object.keys(body).length === 2) {
      onClose();
      return;
    }

    setPending(true);
    try {
      const res = await fetch(`/api/admin/bookings/${booking.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data.needsConfirmation) {
        setWarnings(data.warnings ?? []);
        return;
      }
      if (!res.ok) {
        setWarnings(null);
        setError(data.error ?? "Something went wrong. Please try again.");
        return;
      }
      setWarnings(null);
      router.refresh();
      onClose();
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setPending(false);
    }
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void submit(false);
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6 border border-border p-6">
      <div>
        <label htmlFor="edit-name" className={LABEL}>
          Client name
        </label>
        <input
          id="edit-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => setName((n) => capitalizeName(n))}
          autoCapitalize="words"
          required
          className={FIELD}
        />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="edit-email" className={LABEL}>
            Email (optional)
          </label>
          <input
            id="edit-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoFocus={!init.email}
            className={FIELD}
          />
        </div>
        <div>
          <label htmlFor="edit-phone" className={LABEL}>
            Phone (optional)
          </label>
          <input
            id="edit-phone"
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className={FIELD}
          />
        </div>
      </div>
      <div>
        <label htmlFor="edit-type" className={LABEL}>
          Appointment type
        </label>
        <select
          id="edit-type"
          value={typeId}
          onChange={(e) => editTime({ typeId: e.target.value })}
          className={FIELD}
        >
          {types.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
              {t.active ? "" : " (inactive)"}
            </option>
          ))}
        </select>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <label htmlFor="edit-date" className={LABEL}>
            Date
          </label>
          <input
            id="edit-date"
            type="date"
            value={date}
            onChange={(e) => editTime({ date: e.target.value })}
            required
            className={FIELD}
          />
        </div>
        <div>
          <label htmlFor="edit-start" className={LABEL}>
            Start
          </label>
          <input
            id="edit-start"
            type="time"
            step={300}
            value={start}
            onChange={(e) => editTime({ start: e.target.value })}
            required
            className={FIELD}
          />
        </div>
        <div>
          <label htmlFor="edit-end" className={LABEL}>
            End
          </label>
          <input
            id="edit-end"
            type="time"
            step={300}
            value={end}
            onChange={(e) => editTime({ end: e.target.value })}
            required
            className={FIELD}
          />
        </div>
      </div>
      <div>
        <label htmlFor="edit-notes" className={LABEL}>
          Client notes
        </label>
        <textarea
          id="edit-notes"
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className={`${FIELD} resize-none`}
        />
      </div>
      <div>
        <label htmlFor="edit-internal" className={LABEL}>
          Private notes — only you see these
        </label>
        <textarea
          id="edit-internal"
          rows={2}
          value={internalNotes}
          onChange={(e) => setInternalNotes(e.target.value)}
          className={`${FIELD} resize-none`}
        />
      </div>

      {timeChanged &&
        (email.trim() ? (
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              checked={sendEmail}
              onChange={(e) => setSendEmail(e.target.checked)}
            />
            Email the client about the new time
          </label>
        ) : (
          <p className="text-sm text-muted">
            No email on file — let the client know the new time yourself.
          </p>
        ))}

      {warnings && (
        <ClashWarnings
          warnings={warnings}
          pending={pending}
          onConfirm={() => void submit(true)}
          onDismiss={() => setWarnings(null)}
        />
      )}
      {error && <p className="text-xs text-red-700">{error}</p>}

      <div className="flex gap-3">
        <button type="submit" disabled={pending} className={BUTTON}>
          {pending ? "Saving…" : "Save changes"}
        </button>
        <button type="button" onClick={onClose} disabled={pending} className={LINK_BUTTON}>
          Cancel
        </button>
      </div>
    </form>
  );
}
