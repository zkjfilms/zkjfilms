"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import type { BookingOption } from "@/lib/galleryAdmin";
import { slugify } from "@/lib/galleryUploads";

const INPUT =
  "mt-1 block w-full border-b border-border bg-transparent py-1 text-sm text-foreground outline-none focus:border-accent";
const LABEL = "text-xs uppercase tracking-[0.15em] text-muted";

type Created = { slug: string; password: string; pin: string };

function titleFor(booking: BookingOption): string {
  return booking.typeName ? `${booking.clientName} — ${booking.typeName}` : booking.clientName;
}

export default function NewGalleryForm({
  bookings,
  initialBookingId,
}: {
  bookings: BookingOption[];
  initialBookingId: string;
}) {
  const initialBooking = bookings.find((b) => b.id === initialBookingId);
  const [bookingId, setBookingId] = useState(initialBooking?.id ?? "");
  const [title, setTitle] = useState(initialBooking ? titleFor(initialBooking) : "");
  const [clientName, setClientName] = useState(initialBooking?.clientName ?? "");
  const [clientEmail, setClientEmail] = useState(initialBooking?.clientEmail ?? "");
  const [slug, setSlug] = useState(initialBooking ? slugify(titleFor(initialBooking)) : "");
  const [slugTouched, setSlugTouched] = useState(false);
  const [expiresOn, setExpiresOn] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<Created | null>(null);
  const [copied, setCopied] = useState(false);

  function changeTitle(value: string) {
    setTitle(value);
    if (!slugTouched) setSlug(slugify(value));
  }

  function pickBooking(id: string) {
    setBookingId(id);
    const booking = bookings.find((b) => b.id === id);
    if (!booking) return;
    setClientName(booking.clientName);
    setClientEmail(booking.clientEmail ?? "");
    if (!title || !slugTouched) changeTitle(titleFor(booking));
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/admin/galleries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ slug, title, clientName, clientEmail, bookingId: bookingId || null, expiresOn: expiresOn || null }),
      });
      const data = (await res.json().catch(() => ({}))) as Partial<Created> & { error?: string };
      if (!res.ok || !data.slug || !data.password || !data.pin) {
        setError(data.error ?? "Couldn’t create the gallery.");
        return;
      }
      setCreated({ slug: data.slug, password: data.password, pin: data.pin });
    } catch {
      setError("Couldn’t reach the server.");
    } finally {
      setSaving(false);
    }
  }

  if (created) {
    const link = `${window.location.origin}/gallery/${created.slug}`;
    const text = `${link}\nPassword: ${created.password}\nPIN: ${created.pin}`;
    return (
      <div className="space-y-6 border border-border bg-background p-6">
        <p className="font-serif text-2xl italic text-foreground">Gallery created</p>
        <dl className="space-y-2 text-sm">
          <div>
            <dt className={LABEL}>Link</dt>
            <dd className="text-foreground">{link}</dd>
          </div>
          <div>
            <dt className={LABEL}>Password</dt>
            <dd className="font-mono text-foreground">{created.password}</dd>
          </div>
          <div>
            <dt className={LABEL}>PIN</dt>
            <dd className="font-mono text-foreground">{created.pin}</dd>
          </div>
        </dl>
        <p className="text-xs text-muted">
          Shown once — only scrambled copies are stored. You don’t need to save them: “Send gallery
          ready email” on the gallery page makes and emails a fresh password and PIN when the photos
          are in.
        </p>
        <div className="flex flex-wrap items-center gap-6">
          <Link
            href={`/admin/galleries/${created.slug}`}
            className="border border-foreground px-5 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background"
          >
            Upload photos
          </Link>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(text).then(() => setCopied(true), () => {});
            }}
            className="text-xs uppercase tracking-[0.15em] text-muted underline underline-offset-4 hover:text-foreground"
          >
            {copied ? "Copied" : "Copy link, password & PIN"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <label className="block">
        <span className={LABEL}>From a booking (optional)</span>
        <select value={bookingId} onChange={(e) => pickBooking(e.target.value)} className={INPUT}>
          <option value="">No booking</option>
          {bookings.map((b) => (
            <option key={b.id} value={b.id}>
              {b.label}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className={LABEL}>Title</span>
        <input
          required
          value={title}
          maxLength={120}
          onChange={(e) => changeTitle(e.target.value)}
          placeholder="Jane Doe — Creative Portraits"
          className={INPUT}
        />
      </label>
      <div className="grid gap-6 sm:grid-cols-2">
        <label className="block">
          <span className={LABEL}>Client name</span>
          <input
            required
            value={clientName}
            maxLength={200}
            autoCapitalize="words"
            onChange={(e) => setClientName(e.target.value)}
            className={INPUT}
          />
        </label>
        <label className="block">
          <span className={LABEL}>Client email (optional)</span>
          <input
            type="email"
            value={clientEmail}
            maxLength={254}
            onChange={(e) => setClientEmail(e.target.value)}
            className={INPUT}
          />
        </label>
      </div>
      <label className="block">
        <span className={LABEL}>Web address</span>
        <span className="mt-1 flex items-baseline gap-1 text-sm text-muted">
          /gallery/
          <input
            required
            value={slug}
            maxLength={60}
            pattern="[a-z0-9]+(-[a-z0-9]+)*"
            title="Lowercase letters, numbers and single hyphens"
            onChange={(e) => {
              setSlug(e.target.value.toLowerCase());
              setSlugTouched(true);
            }}
            className="flex-1 border-b border-border bg-transparent py-1 text-foreground outline-none focus:border-accent"
          />
        </span>
      </label>
      <label className="block sm:w-1/2">
        <span className={LABEL}>Expires (optional)</span>
        <input type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} className={INPUT} />
        <span className="mt-1 block text-xs text-muted">
          {expiresOn ? "Closes at the end of that day." : "Leave blank to keep it open."}
        </span>
      </label>
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={saving}
        className="border border-foreground px-6 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background disabled:opacity-50"
      >
        {saving ? "Creating…" : "Create gallery"}
      </button>
    </form>
  );
}
