"use client";

/* eslint-disable @next/next/no-img-element -- signed R2 preview URLs */

import { useState } from "react";
import Link from "next/link";
import { adminApi } from "@/lib/browserUpload";
import { CATEGORY_LABELS, MEDIA_CATEGORIES, type MediaCategory } from "@/lib/mediaLibrary";
import { namesMatch } from "@/lib/names";
import type { ReleaseStatus } from "@/lib/releaseStatus";
import type { AdminPhoto } from "./GalleryPhotos";

type Result = { filename: string; status: "added" | "exists" | "failed"; error?: string };

// Review step before photos are copied into the site library. Copying does
// not publish anything — a photo appears on the site only once placed.
export default function PromotePanel({
  slug, galleryTitle, clientName, release, photos, promoted, onClose, onDone,
}: {
  slug: string;
  galleryTitle: string;
  clientName: string;
  release: ReleaseStatus | null;
  photos: AdminPhoto[];
  promoted: Set<string>;
  onClose: () => void;
  onDone: () => void;
}) {
  const [category, setCategory] = useState<MediaCategory>("general");
  const [alts, setAlts] = useState<Record<string, string>>({});
  const [typed, setTyped] = useState("");
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<Result[]>([]);

  const signed = release?.kind === "signed";
  const confirmed = signed || namesMatch(typed, clientName);
  const todo = photos.filter((p) => !promoted.has(p.filename));

  async function promote(list: AdminPhoto[]) {
    setRunning(true);
    const out: Result[] = [];
    for (const p of list) {
      try {
        const r = await adminApi<{ status: "added" | "exists" }>(`/api/admin/galleries/${slug}/promote`, {
          filename: p.filename,
          category,
          alt: alts[p.filename] ?? "",
          confirmName: signed ? undefined : typed,
        });
        out.push({ filename: p.filename, status: r.status });
      } catch (err) {
        out.push({ filename: p.filename, status: "failed", error: err instanceof Error ? err.message : "Failed." });
      }
      setResults([...out]);
    }
    setRunning(false);
    if (out.some((r) => r.status === "added")) onDone();
  }

  const failed = results.filter((r) => r.status === "failed");

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/60 p-6" role="dialog" aria-modal="true">
      <div className="w-full max-w-4xl bg-background p-6">
        <p className="text-xs uppercase tracking-[0.2em] text-muted">Use on site</p>
        <h2 className="mt-1 font-serif text-2xl italic">{clientName} · {galleryTitle}</h2>
        <p className="mt-2 text-sm text-muted">
          These copies go into the library only. Nothing appears on the site until you place it in Site photos.
          Location data is removed.
        </p>

        {release?.kind === "signed" ? (
          <p className="mt-4 border border-accent p-3 text-sm text-accent">
            Model release signed {new Date(release.signedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}.
          </p>
        ) : (
          <div className="mt-4 border border-red-700 p-3 text-sm">
            <p className="text-red-700">
              {release?.kind === "no_booking"
                ? "This gallery isn’t linked to a booking, so there’s no model release on file."
                : release === null
                  ? "Couldn’t check for a model release."
                  : release.partnerUnsigned
                    ? "The client signed the model release, but their partner hasn’t signed their copy yet. Both signatures are needed."
                    : "No signed model release for this booking."}
            </p>
            <label className="mt-2 block text-foreground">
              Type the client&rsquo;s name (<strong>{clientName}</strong>) to confirm you have permission:
              <input value={typed} onChange={(e) => setTyped(e.target.value)} className="mt-1 w-full border border-border bg-background p-2" />
            </label>
          </div>
        )}

        <label className="mt-4 block text-sm">
          Category{" "}
          <select value={category} onChange={(e) => setCategory(e.target.value as MediaCategory)} className="ml-2 border border-border bg-background px-2 py-1">
            {MEDIA_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
          </select>
        </label>

        <ul className="mt-4 space-y-6">
          {photos.map((p) => {
            const result = results.find((r) => r.filename === p.filename);
            return (
              <li key={p.filename} className="grid gap-3 sm:grid-cols-[2fr_1fr]">
                <img src={p.previewUrl} alt="" className="max-h-[60vh] w-full object-contain bg-foreground/5" />
                <div className="text-sm">
                  <p className="truncate text-muted">{p.filename}</p>
                  {promoted.has(p.filename) ? (
                    <p className="mt-2">Already in library — <Link href="/admin/library" className="underline">open library</Link></p>
                  ) : (
                    <label className="mt-2 block">
                      Alt text (optional now, required before placing)
                      <textarea rows={3} maxLength={400} value={alts[p.filename] ?? ""}
                        onChange={(e) => setAlts((a) => ({ ...a, [p.filename]: e.target.value }))}
                        className="mt-1 w-full border border-border bg-background p-2" />
                    </label>
                  )}
                  {result && (
                    <p className={`mt-2 ${result.status === "failed" ? "text-red-700" : "text-accent"}`}>
                      {result.status === "added" ? "Added to library" : result.status === "exists" ? "Already in library" : result.error}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>

        <div className="sticky bottom-0 mt-6 flex flex-wrap items-center gap-4 border-t border-border bg-background pt-4">
          <button type="button" disabled={!confirmed || running || todo.length === 0} onClick={() => promote(todo)}
            className="border border-foreground px-5 py-2 text-xs uppercase tracking-[0.2em] hover:bg-foreground hover:text-background disabled:opacity-50">
            {running ? "Copying…" : `Add ${todo.length} to library`}
          </button>
          {failed.length > 0 && !running && (
            <button type="button" onClick={() => promote(photos.filter((p) => failed.some((f) => f.filename === p.filename)))}
              className="text-xs uppercase tracking-[0.15em] underline">Retry {failed.length} failed</button>
          )}
          <button type="button" disabled={running} onClick={onClose} className="text-xs uppercase tracking-[0.15em] text-muted underline">
            {results.length > 0 ? "Done" : "Cancel"}
          </button>
        </div>
      </div>
    </div>
  );
}
