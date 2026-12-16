"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { adminApi } from "@/lib/browserUpload";
import { publicImageUrl } from "@/lib/media";
import { CATEGORY_LABELS, MEDIA_CATEGORIES, normalizeTags, type MediaAsset, type MediaCategory } from "@/lib/mediaLibrary";

// Side panel for one library photo: alt, category, tags, source, usage,
// delete. Also used inline by the site photos picker to fill missing alt.
export default function AssetPanel({
  asset,
  usedIn,
  onSaved,
  onDeleted,
  onClose,
}: {
  asset: MediaAsset;
  usedIn: string[];
  onSaved: (asset: MediaAsset) => void;
  onDeleted?: (id: string) => void;
  onClose: () => void;
}) {
  const [alt, setAlt] = useState(asset.alt);
  const [category, setCategory] = useState<MediaCategory>(asset.category);
  const [tags, setTags] = useState(asset.tags.join(", "));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [suggesting, setSuggesting] = useState(false);

  // Fills the alt field with Claude's draft; nothing is saved until Save.
  async function suggest() {
    setSuggesting(true);
    setMessage("");
    try {
      const { alt: draft } = await adminApi<{ alt: string }>(`/api/admin/library/assets/${asset.id}/suggest-alt`, {});
      setAlt(draft);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Couldn't get a suggestion.");
    } finally {
      setSuggesting(false);
    }
  }

  async function save() {
    setBusy(true);
    setMessage("");
    try {
      const { asset: saved } = await adminApi<{ asset: MediaAsset }>(
        `/api/admin/library/assets/${asset.id}`,
        { alt, category, tags: normalizeTags(tags.split(",")) },
        "PATCH",
      );
      onSaved(saved);
      setMessage("Saved.");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Couldn’t save.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setMessage("");
    try {
      await adminApi(`/api/admin/library/assets/${asset.id}`, undefined, "DELETE");
      onDeleted?.(asset.id);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Couldn’t delete.");
      setConfirmDelete(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="fixed inset-y-0 right-0 z-[70] w-full max-w-md overflow-y-auto border-l border-border bg-background p-6 shadow-xl">
      <div className="mb-4 flex justify-between">
        <p className="text-xs uppercase tracking-[0.2em] text-muted">Photo</p>
        <button type="button" onClick={onClose} className="text-xs uppercase tracking-[0.15em] text-muted underline">
          Close
        </button>
      </div>
      <div className="relative mb-4 w-full" style={{ aspectRatio: `${asset.width} / ${asset.height}` }}>
        <Image src={publicImageUrl(asset.key)} alt="" fill sizes="448px" className="object-contain" />
      </div>
      <p className="mb-4 text-xs text-muted">{asset.width}×{asset.height}</p>

      <label className="block text-sm text-foreground">
        Alt text <span className="text-muted">(required to place on the site)</span>
        <textarea value={alt} onChange={(e) => setAlt(e.target.value)} rows={3} maxLength={400}
          className="mt-1 w-full border border-border bg-background p-2 text-sm" />
      </label>
      <button type="button" disabled={busy || suggesting} onClick={suggest}
        className="mt-1 text-xs uppercase tracking-[0.15em] text-accent underline disabled:opacity-50">
        {suggesting ? "Suggesting…" : "Suggest alt text"}
      </button>
      {suggesting ? null : alt !== asset.alt && alt.trim() ? (
        <p className="mt-1 text-xs text-muted">Review the suggestion, edit if needed, then Save.</p>
      ) : null}
      <label className="mt-3 block text-sm text-foreground">
        Category
        <select value={category} onChange={(e) => setCategory(e.target.value as MediaCategory)}
          className="mt-1 w-full border border-border bg-background p-2 text-sm">
          {MEDIA_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
        </select>
      </label>
      <label className="mt-3 block text-sm text-foreground">
        Tags <span className="text-muted">(comma-separated)</span>
        <input value={tags} onChange={(e) => setTags(e.target.value)}
          className="mt-1 w-full border border-border bg-background p-2 text-sm" />
      </label>
      <button type="button" disabled={busy} onClick={save}
        className="mt-4 border border-foreground px-5 py-2 text-xs uppercase tracking-[0.2em] hover:bg-foreground hover:text-background disabled:opacity-50">
        Save
      </button>

      <dl className="mt-6 space-y-2 text-sm">
        <div>
          <dt className="text-xs uppercase tracking-[0.15em] text-muted">From</dt>
          <dd>
            {asset.source_client_name ? (
              <>
                {asset.source_client_name} · {asset.source_filename}
                {asset.source_booking_id && (
                  <> · <Link className="underline" href={`/admin/bookings/${asset.source_booking_id}`}>booking</Link></>
                )}
              </>
            ) : (
              "Direct upload / original site photo"
            )}
          </dd>
        </div>
        {asset.release_override_at && (
          <div>
            <dt className="text-xs uppercase tracking-[0.15em] text-red-700">Release override</dt>
            <dd>
              No signed release; confirmed by typing “{asset.release_override_name}” on{" "}
              {new Date(asset.release_override_at).toLocaleDateString("en-US")}.
            </dd>
          </div>
        )}
        <div>
          <dt className="text-xs uppercase tracking-[0.15em] text-muted">Used on</dt>
          <dd>{usedIn.length > 0 ? usedIn.join(", ") : "Not placed anywhere"}</dd>
        </div>
      </dl>

      {onDeleted && (
        <div className="mt-6 border-t border-border pt-4">
          {usedIn.length > 0 ? (
            <p className="text-xs text-muted">Remove it from {usedIn.join(", ")} before deleting.</p>
          ) : confirmDelete ? (
            <div className="flex items-center gap-4 text-xs">
              <span>Delete from the library?</span>
              <button type="button" disabled={busy} onClick={remove} className="uppercase tracking-[0.15em] text-red-700 underline">Delete</button>
              <button type="button" onClick={() => setConfirmDelete(false)} className="uppercase tracking-[0.15em] text-muted underline">Keep</button>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirmDelete(true)}
              className="text-xs uppercase tracking-[0.15em] text-red-700 underline">Delete from library</button>
          )}
        </div>
      )}
      {message && <p className="mt-4 text-sm text-muted">{message}</p>}
    </aside>
  );
}
