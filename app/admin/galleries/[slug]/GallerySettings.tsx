"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { BookingOption } from "@/lib/galleryAdmin";

const INPUT =
  "mt-1 block w-full border-b border-border bg-transparent py-1 text-sm text-foreground outline-none focus:border-accent";
const LABEL = "text-xs uppercase tracking-[0.15em] text-muted";

async function send(url: string, method: "PATCH" | "DELETE", body: unknown): Promise<string | null> {
  try {
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) return null;
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    return data.error ?? "Something went wrong.";
  } catch {
    return "Couldn’t reach the server.";
  }
}

export default function GallerySettings({
  slug,
  initial,
  bookings,
}: {
  slug: string;
  initial: {
    title: string;
    clientName: string;
    clientEmail: string;
    bookingId: string;
    expiresOn: string; // "" = never
    archived: boolean;
  };
  bookings: BookingOption[];
}) {
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState("");
  const [archiveBusy, setArchiveBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [deleting, setDeleting] = useState(false);

  function set<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
    setForm((f) => ({ ...f, [key]: value }));
    setStatus("idle");
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setStatus("saving");
    setError("");
    // Only what changed — re-sending an untouched expiry would rewrite a
    // one set by the old command-line tool (stored at midnight UTC) to the
    // end of the prior day.
    const changes: Record<string, unknown> = {};
    if (form.title !== saved.title) changes.title = form.title;
    if (form.clientName !== saved.clientName) changes.clientName = form.clientName;
    if (form.clientEmail !== saved.clientEmail) changes.clientEmail = form.clientEmail;
    if (form.bookingId !== saved.bookingId) changes.bookingId = form.bookingId || null;
    if (form.expiresOn !== saved.expiresOn) changes.expiresOn = form.expiresOn || null;
    if (Object.keys(changes).length === 0) {
      setStatus("saved");
      return;
    }
    const err = await send(`/api/admin/galleries/${slug}`, "PATCH", changes);
    if (err) {
      setError(err);
      setStatus("idle");
      return;
    }
    setSaved(form);
    setStatus("saved");
    router.refresh();
  }

  async function toggleArchive() {
    setArchiveBusy(true);
    setError("");
    const err = await send(`/api/admin/galleries/${slug}`, "PATCH", { archived: !form.archived });
    setArchiveBusy(false);
    if (err) return setError(err);
    setForm((f) => ({ ...f, archived: !f.archived }));
    router.refresh();
  }

  async function deleteGallery() {
    setDeleting(true);
    setError("");
    const err = await send(`/api/admin/galleries/${slug}`, "DELETE", { confirm: confirmText.trim() });
    setDeleting(false);
    if (err) return setError(err);
    router.push("/admin/galleries");
    router.refresh();
  }

  return (
    <section className="border border-border bg-background p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs uppercase tracking-[0.2em] text-muted">Gallery settings</p>
        <span className={`text-xs uppercase tracking-[0.15em] ${form.archived ? "text-accent" : "text-muted"}`}>
          {form.archived ? "Archived — client can’t open it" : "Live"}
        </span>
      </div>

      <form onSubmit={save} className="mt-4 grid gap-5 sm:grid-cols-2">
        <label className="block">
          <span className={LABEL}>Title</span>
          <input value={form.title} maxLength={120} onChange={(e) => set("title", e.target.value)} className={INPUT} />
        </label>
        <label className="block">
          <span className={LABEL}>Booking</span>
          <select
            value={form.bookingId}
            onChange={(e) => {
              const booking = bookings.find((b) => b.id === e.target.value);
              setForm((f) => ({
                ...f,
                bookingId: e.target.value,
                clientName: booking?.clientName ?? f.clientName,
                clientEmail: booking?.clientEmail ?? f.clientEmail,
              }));
              setStatus("idle");
            }}
            className={INPUT}
          >
            <option value="">Not linked</option>
            {bookings.map((b) => (
              <option key={b.id} value={b.id}>
                {b.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={LABEL}>Client name</span>
          <input
            value={form.clientName}
            maxLength={200}
            autoCapitalize="words"
            onChange={(e) => set("clientName", e.target.value)}
            className={INPUT}
          />
        </label>
        <label className="block">
          <span className={LABEL}>Client email</span>
          <input
            type="email"
            value={form.clientEmail}
            maxLength={254}
            onChange={(e) => set("clientEmail", e.target.value)}
            className={INPUT}
          />
        </label>
        <div>
          <label className="block">
            <span className={LABEL}>Expires</span>
            <input
              type="date"
              value={form.expiresOn}
              onChange={(e) => set("expiresOn", e.target.value)}
              className={INPUT}
            />
          </label>
          <span className="mt-1 flex flex-wrap gap-3 text-xs">
            {form.expiresOn ? (
              <button type="button" onClick={() => set("expiresOn", "")} className="text-muted underline underline-offset-4">
                Never expire
              </button>
            ) : (
              <span className="text-muted">Never expires</span>
            )}
          </span>
        </div>
        <div className="flex items-end gap-4">
          <button
            type="submit"
            disabled={status === "saving"}
            className="border border-foreground px-5 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background disabled:opacity-50"
          >
            {status === "saving" ? "Saving…" : status === "saved" ? "Saved" : "Save"}
          </button>
        </div>
      </form>

      <div className="mt-6 flex flex-wrap items-center gap-6 border-t border-border pt-4">
        <button
          type="button"
          disabled={archiveBusy}
          onClick={toggleArchive}
          className="text-xs uppercase tracking-[0.15em] text-muted underline underline-offset-4 hover:text-foreground disabled:opacity-50"
        >
          {form.archived ? "Unarchive (reopen for the client)" : "Archive (close it, keep photos)"}
        </button>
        <button
          type="button"
          onClick={() => setDeleteOpen((v) => !v)}
          className="text-xs uppercase tracking-[0.15em] text-red-700 underline underline-offset-4"
        >
          Delete gallery
        </button>
      </div>

      {deleteOpen && (
        <div className="mt-4 border border-red-700 p-4">
          <p className="text-sm text-foreground">
            This permanently deletes the gallery and every photo, video and download in it. It can’t be
            undone. Type <strong>{slug}</strong> to confirm.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-4">
            <input
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              aria-label="Type the gallery address to confirm"
              className="border-b border-border bg-transparent py-1 text-sm text-foreground outline-none focus:border-red-700"
            />
            <button
              type="button"
              disabled={confirmText.trim() !== slug || deleting}
              onClick={deleteGallery}
              className="border border-red-700 px-4 py-2 text-xs uppercase tracking-[0.15em] text-red-700 transition-colors hover:bg-red-700 hover:text-white disabled:opacity-40"
            >
              {deleting ? "Deleting…" : "Delete forever"}
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {error}
        </p>
      )}
    </section>
  );
}
