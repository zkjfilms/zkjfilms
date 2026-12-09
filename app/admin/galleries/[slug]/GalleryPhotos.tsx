"use client";

/* eslint-disable @next/next/no-img-element -- signed R2 URLs, same as the client gallery */

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { ReleaseStatus } from "@/lib/releaseStatus";
import PromotePanel from "./PromotePanel";

export type AdminPhoto = {
  key: string;
  filename: string;
  thumbUrl: string;
  previewUrl: string;
  isVideo: boolean;
  size: number;
  favorited: boolean;
};

function formatSize(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${(bytes / 1e6).toFixed(1)} MB`;
}

export default function GalleryPhotos({
  slug,
  photos,
  hasZip,
  galleryTitle,
  clientName,
  release,
  promotedFilenames,
}: {
  slug: string;
  photos: AdminPhoto[];
  hasZip: boolean;
  galleryTitle: string;
  clientName: string;
  release: ReleaseStatus | null;
  promotedFilenames: string[];
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState<"remove" | "zip" | null>(null);
  const [message, setMessage] = useState("");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [promoting, setPromoting] = useState(false);

  const favoriteCount = photos.filter((p) => p.favorited).length;
  const shown = favoritesOnly ? photos.filter((p) => p.favorited) : photos;
  const totalBytes = photos.reduce((sum, p) => sum + p.size, 0);

  function toggle(filename: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(filename)) next.delete(filename);
      else next.add(filename);
      return next;
    });
    setConfirming(false);
  }

  async function remove() {
    setBusy("remove");
    setMessage("");
    const res = await fetch(`/api/admin/galleries/${slug}/photos`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filenames: [...selected] }),
    }).catch(() => null);
    setBusy(null);
    setConfirming(false);
    if (!res?.ok) {
      const data = (await res?.json().catch(() => ({}))) as { error?: string } | undefined;
      setMessage(data?.error ?? "Couldn’t remove those photos. Try again.");
      return;
    }
    setMessage(
      `Removed ${selected.size} ${selected.size === 1 ? "file" : "files"}. Rebuild the “Download all” zip when you’re done editing.`,
    );
    setSelected(new Set());
    router.refresh();
  }

  async function buildZip() {
    setBusy("zip");
    setMessage("Building the “Download all” zip — this can take a few minutes for big galleries…");
    const res = await fetch(`/api/admin/galleries/${slug}/zip`, { method: "POST" }).catch(() => null);
    setBusy(null);
    setMessage(
      res?.ok
        ? "“Download all” zip is ready."
        : "Couldn’t build the zip (the gallery may be too large). Clients can still download everything — it zips in their browser.",
    );
    router.refresh();
  }

  if (photos.length === 0) {
    return <p className="text-sm text-muted">No photos yet — upload some above.</p>;
  }

  return (
    <section>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-foreground">
          {photos.length} {photos.length === 1 ? "file" : "files"} · {formatSize(totalBytes)}
          {favoriteCount > 0 && <span className="text-muted"> · {favoriteCount} client favorites</span>}
        </p>
        <div className="flex flex-wrap items-center gap-4">
          {favoriteCount > 0 && (
            <label className="flex items-center gap-2 text-xs uppercase tracking-[0.15em] text-muted">
              <input
                type="checkbox"
                checked={favoritesOnly}
                onChange={(e) => setFavoritesOnly(e.target.checked)}
              />
              Favorites only
            </label>
          )}
          <span className={`text-xs ${hasZip ? "text-muted" : "text-accent"}`}>
            {hasZip ? "“Download all” zip up to date" : "“Download all” zip needs rebuilding"}
          </span>
          <button
            type="button"
            disabled={busy !== null}
            onClick={buildZip}
            className="text-xs uppercase tracking-[0.15em] text-muted underline underline-offset-4 hover:text-foreground disabled:opacity-50"
          >
            {busy === "zip" ? "Building…" : hasZip ? "Rebuild zip" : "Build zip"}
          </button>
        </div>
      </div>

      <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
        {shown.map((photo) => {
          const isSelected = selected.has(photo.filename);
          return (
            <li key={photo.key}>
              <button
                type="button"
                onClick={() => toggle(photo.filename)}
                aria-pressed={isSelected}
                aria-label={`${isSelected ? "Unselect" : "Select"} ${photo.filename}`}
                className={`relative block aspect-square w-full overflow-hidden border-2 ${
                  isSelected ? "border-accent" : "border-transparent"
                }`}
              >
                {photo.isVideo ? (
                  <span className="flex h-full w-full items-center justify-center bg-foreground/5 text-xs uppercase tracking-[0.15em] text-muted">
                    Video
                  </span>
                ) : (
                  <img src={photo.thumbUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
                )}
                {photo.favorited && (
                  <span className="absolute left-1 top-1 bg-background/90 px-1 text-xs text-accent" aria-label="Client favorite">
                    &#9829;
                  </span>
                )}
                {promotedFilenames.includes(photo.filename) && (
                  <span className="absolute bottom-1 left-1 bg-background/90 px-1 text-xs text-accent">
                    On site library
                  </span>
                )}
                {isSelected && (
                  <span className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-accent text-xs text-white">
                    &#10003;
                  </span>
                )}
              </button>
              <p className="mt-1 truncate text-[10px] text-muted" title={photo.filename}>
                {photo.filename}
              </p>
            </li>
          );
        })}
      </ul>

      {selected.size > 0 && (
        <div className="sticky bottom-0 z-10 mt-4 flex flex-wrap items-center justify-between gap-3 border border-foreground bg-background p-4 shadow-lg">
          <p className="text-sm text-foreground">{selected.size} selected</p>
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={() => {
                setSelected(new Set());
                setConfirming(false);
              }}
              className="text-xs uppercase tracking-[0.15em] text-muted underline underline-offset-4"
            >
              Clear
            </button>
            {(() => {
              const photosSelected = photos.filter((p) => selected.has(p.filename) && !p.isVideo);
              return (
                <button
                  type="button"
                  disabled={photosSelected.length === 0}
                  onClick={() => setPromoting(true)}
                  title={photosSelected.length === 0 ? "Videos can’t go in the site library" : undefined}
                  className="border border-foreground px-4 py-2 text-xs uppercase tracking-[0.15em] text-foreground hover:bg-foreground hover:text-background disabled:opacity-50"
                >
                  Use on site ({photosSelected.length})
                </button>
              );
            })()}
            {confirming ? (
              <>
                <span className="text-xs text-foreground">Permanently remove {selected.size}?</span>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={remove}
                  className="text-xs uppercase tracking-[0.15em] text-red-700 underline underline-offset-4"
                >
                  {busy === "remove" ? "Removing…" : "Remove"}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirming(false)}
                  className="text-xs uppercase tracking-[0.15em] text-muted underline underline-offset-4"
                >
                  Keep
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirming(true)}
                className="border border-red-700 px-4 py-2 text-xs uppercase tracking-[0.15em] text-red-700 transition-colors hover:bg-red-700 hover:text-white"
              >
                Remove from gallery
              </button>
            )}
          </div>
        </div>
      )}

      {message && <p className="mt-4 text-sm text-muted">{message}</p>}

      {promoting && (
        <PromotePanel
          slug={slug}
          galleryTitle={galleryTitle}
          clientName={clientName}
          release={release}
          photos={photos.filter((p) => selected.has(p.filename) && !p.isVideo)}
          promoted={new Set(promotedFilenames)}
          onClose={() => setPromoting(false)}
          onDone={() => router.refresh()}
        />
      )}
    </section>
  );
}
