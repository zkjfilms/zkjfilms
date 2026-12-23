"use client";

import { useState, type ChangeEvent, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { DOCUMENT_TYPE_OPTIONS } from "@/lib/documents/schema";
import type { AppointmentType } from "./AppointmentTypeList";

type Status = "idle" | "loading" | "error";

const DEFAULT_COLOR = "#4f46e5";

function toFormState(appointmentType: AppointmentType | null) {
  if (!appointmentType) {
    return {
      name: "",
      durationMinutes: "30",
      bufferBeforeMinutes: "0",
      bufferAfterMinutes: "0",
      priceDollars: "",
      requiresPayment: false,
      usesBoudoirReminder: false,
      isPublic: true,
      color: DEFAULT_COLOR,
      bookingDocument: "",
      couples: false,
      description: "",
    };
  }
  return {
    name: appointmentType.name,
    durationMinutes: String(appointmentType.duration_minutes),
    bufferBeforeMinutes: String(appointmentType.buffer_before_minutes),
    bufferAfterMinutes: String(appointmentType.buffer_after_minutes),
    priceDollars: (appointmentType.price_cents / 100).toString(),
    requiresPayment: appointmentType.requires_payment,
    usesBoudoirReminder: appointmentType.uses_boudoir_reminder,
    isPublic: appointmentType.is_public,
    color: appointmentType.color,
    bookingDocument: appointmentType.booking_document ?? "",
    couples: !!appointmentType.couples,
    description: appointmentType.description ?? "",
  };
}

export default function AppointmentTypeForm({
  appointmentType = null,
  onDone,
  onCancel,
}: {
  appointmentType?: AppointmentType | null;
  onDone: () => void;
  onCancel: () => void;
}) {
  const router = useRouter();
  const [form, setForm] = useState(() => toFormState(appointmentType));
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState("");

  const isEditing = appointmentType !== null;

  function handleChange(
    e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>,
  ) {
    const { name, value, type } = e.target;
    const checked = e.target instanceof HTMLInputElement && e.target.checked;
    setForm((prev) => ({
      ...prev,
      [name]: type === "checkbox" ? checked : value,
    }));
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setStatus("loading");
    setError("");

    const durationMinutes = Number(form.durationMinutes);
    const bufferBeforeMinutes = Number(form.bufferBeforeMinutes);
    const bufferAfterMinutes = Number(form.bufferAfterMinutes);
    const priceCents = Math.round(Number(form.priceDollars) * 100);

    if (!form.name.trim()) {
      setError("Enter a name.");
      setStatus("error");
      return;
    }
    if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
      setError("Enter a valid duration.");
      setStatus("error");
      return;
    }
    if (!Number.isFinite(bufferBeforeMinutes) || bufferBeforeMinutes < 0) {
      setError("Enter a valid buffer before.");
      setStatus("error");
      return;
    }
    if (!Number.isFinite(bufferAfterMinutes) || bufferAfterMinutes < 0) {
      setError("Enter a valid buffer after.");
      setStatus("error");
      return;
    }
    if (!Number.isFinite(priceCents) || priceCents < 0) {
      setError("Enter a valid price.");
      setStatus("error");
      return;
    }

    const body = {
      name: form.name.trim(),
      durationMinutes,
      bufferBeforeMinutes,
      bufferAfterMinutes,
      priceCents,
      requiresPayment: form.requiresPayment,
      usesBoudoirReminder: form.usesBoudoirReminder,
      isPublic: form.isPublic,
      color: form.color,
      bookingDocument: form.bookingDocument || null,
      couples: !!form.bookingDocument && form.couples,
      description: form.description.trim() || null,
    };

    try {
      const response = await fetch(
        isEditing
          ? `/api/admin/appointment-types/${appointmentType.id}`
          : "/api/admin/appointment-types",
        {
          method: isEditing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );

      const data: { error?: string } = await response.json();

      if (!response.ok) {
        setError(data.error ?? "Something went wrong. Please try again.");
        setStatus("error");
        return;
      }

      setStatus("idle");
      router.refresh();
      onDone();
    } catch {
      setError("Something went wrong. Please try again.");
      setStatus("error");
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="max-w-lg space-y-4 border border-border p-6"
    >
      <div>
        <label
          htmlFor="name"
          className="block text-xs uppercase tracking-[0.15em] text-muted"
        >
          Name
        </label>
        <input
          id="name"
          name="name"
          type="text"
          required
          value={form.name}
          onChange={handleChange}
          className="mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent"
        />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <label
            htmlFor="durationMinutes"
            className="block text-xs uppercase tracking-[0.15em] text-muted"
          >
            Duration (min)
          </label>
          <input
            id="durationMinutes"
            name="durationMinutes"
            type="number"
            min="1"
            step="1"
            required
            value={form.durationMinutes}
            onChange={handleChange}
            className="mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent"
          />
        </div>
        <div>
          <label
            htmlFor="bufferBeforeMinutes"
            className="block text-xs uppercase tracking-[0.15em] text-muted"
          >
            Buffer before (min)
          </label>
          <input
            id="bufferBeforeMinutes"
            name="bufferBeforeMinutes"
            type="number"
            min="0"
            step="1"
            required
            value={form.bufferBeforeMinutes}
            onChange={handleChange}
            className="mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent"
          />
        </div>
        <div>
          <label
            htmlFor="bufferAfterMinutes"
            className="block text-xs uppercase tracking-[0.15em] text-muted"
          >
            Buffer after (min)
          </label>
          <input
            id="bufferAfterMinutes"
            name="bufferAfterMinutes"
            type="number"
            min="0"
            step="1"
            required
            value={form.bufferAfterMinutes}
            onChange={handleChange}
            className="mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label
            htmlFor="priceDollars"
            className="block text-xs uppercase tracking-[0.15em] text-muted"
          >
            Price ($)
          </label>
          <input
            id="priceDollars"
            name="priceDollars"
            type="number"
            min="0"
            step="0.01"
            required
            value={form.priceDollars}
            onChange={handleChange}
            className="mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent"
          />
        </div>
        <div>
          <label
            htmlFor="color"
            className="block text-xs uppercase tracking-[0.15em] text-muted"
          >
            Color
          </label>
          <input
            id="color"
            name="color"
            type="color"
            value={form.color}
            onChange={handleChange}
            className="mt-2 h-10 w-full border border-border bg-transparent"
          />
        </div>
      </div>

      <label className="flex items-center gap-2 text-sm text-foreground">
        <input
          type="checkbox"
          name="requiresPayment"
          checked={form.requiresPayment}
          onChange={handleChange}
          className="h-4 w-4 border-border accent-accent"
        />
        Requires payment at booking
      </label>

      <label className="flex items-center gap-2 text-sm text-foreground">
        <input
          type="checkbox"
          name="usesBoudoirReminder"
          checked={form.usesBoudoirReminder}
          onChange={handleChange}
          className="h-4 w-4 border-border accent-accent"
        />
        Use boudoir-specific pre-session reminder email
      </label>

      <div>
        <label className="flex items-center gap-2 text-sm text-foreground">
          <input
            type="checkbox"
            name="isPublic"
            checked={form.isPublic}
            onChange={handleChange}
            className="h-4 w-4 border-border accent-accent"
          />
          Show on the public booking page
        </label>
        <p className="mt-1 pl-6 text-xs text-muted">
          Unchecked = private: hidden from /book, the homepage, and the FAQ, but still usable
          in invoices and bookable by anyone you send its private link.
        </p>
      </div>

      <div>
        <label
          htmlFor="description"
          className="block text-xs uppercase tracking-[0.15em] text-muted"
        >
          What&apos;s included (shown on /book)
        </label>
        <textarea
          id="description"
          name="description"
          value={form.description}
          onChange={handleChange}
          rows={3}
          maxLength={400}
          placeholder="e.g. 1 outfit, 10 edited images, private online gallery"
          className="mt-2 w-full border border-border bg-transparent p-2 text-sm text-foreground outline-none focus:border-accent"
        />
        <p className="mt-1 text-xs text-muted">Optional. One short line works best on phones.</p>
      </div>

      <div>
        <label
          htmlFor="bookingDocument"
          className="block text-xs uppercase tracking-[0.15em] text-muted"
        >
          Document to send when booked
        </label>
        <select
          id="bookingDocument"
          name="bookingDocument"
          value={form.bookingDocument}
          onChange={handleChange}
          className="mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent"
        >
          <option value="">None</option>
          {DOCUMENT_TYPE_OPTIONS.map((o) => (
            <option key={o.type} value={o.type}>
              {o.label}
            </option>
          ))}
        </select>
      </div>

      {form.bookingDocument && (
        <div>
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input
              type="checkbox"
              name="couples"
              checked={form.couples}
              onChange={handleChange}
              className="h-4 w-4 border-border accent-accent"
            />
            Couples session
          </label>
          <p className="mt-1 text-xs text-muted">
            The booking form asks for the partner&apos;s name and email, and each person gets their own copy to
            sign. The release only counts once both are signed.
          </p>
        </div>
      )}

      {error && <p className="text-xs text-red-700">{error}</p>}

      <div className="flex items-center gap-4">
        <button
          type="submit"
          disabled={status === "loading"}
          className="border border-foreground px-6 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background disabled:cursor-not-allowed disabled:opacity-50"
        >
          {status === "loading" ? "Saving…" : isEditing ? "Save changes" : "Create type"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={status === "loading"}
          className="text-xs uppercase tracking-[0.2em] text-muted transition-colors hover:text-foreground disabled:opacity-50"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
