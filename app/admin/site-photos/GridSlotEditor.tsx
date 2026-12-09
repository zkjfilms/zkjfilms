"use client";

import Image from "next/image";
import { useState } from "react";
import { adminApi } from "@/lib/browserUpload";
import { publicImageUrl } from "@/lib/media";
import { addToTop, moveItem, shuffled, type MediaAsset } from "@/lib/mediaLibrary";
import type { SlotDef } from "@/lib/siteSlots";
import AssetPicker from "./AssetPicker";

// One grid spot: drag (or arrow buttons) to reorder, Shuffle, Add, Remove.
// Every change saves the whole order at once.
export default function GridSlotEditor({
  slot, initialIds, assets, onAssetSaved,
}: {
  slot: SlotDef;
  initialIds: string[];
  assets: MediaAsset[];
  onAssetSaved: (a: MediaAsset) => void;
}) {
  const [ids, setIds] = useState(initialIds);
  const [status, setStatus] = useState<"" | "saving" | "saved" | "error">("");
  const [error, setError] = useState("");
  const [picking, setPicking] = useState(false);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const byId = new Map(assets.map((a) => [a.id, a]));

  async function save(next: string[]) {
    const prev = ids;
    setIds(next);
    setStatus("saving");
    setError("");
    try {
      await adminApi("/api/admin/site-photos/grid", { slot: slot.key, assetIds: next }, "PUT");
      setStatus("saved");
    } catch (err) {
      setIds(prev);
      setStatus("error");
      setError(err instanceof Error ? err.message : "Couldn’t save.");
    }
  }

  const busy = status === "saving";

  return (
    <section className="border border-border p-5">
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <h3 className="text-sm text-foreground">{slot.label}</h3>
        <span className="text-xs text-muted">{ids.length} photos</span>
        <span className="ml-auto flex gap-4 text-xs uppercase tracking-[0.15em]">
          <button type="button" disabled={busy || ids.length < 2} onClick={() => save(shuffled(ids))} className="underline disabled:opacity-50">Shuffle</button>
          <button type="button" disabled={busy} onClick={() => setPicking(true)} className="underline disabled:opacity-50">Add photos</button>
        </span>
      </div>
      {ids.length === 0 ? (
        <p className="text-sm text-muted">Empty — this section is hidden on the site until you add photos.</p>
      ) : (
        <ul className="grid grid-cols-4 gap-2 sm:grid-cols-6 lg:grid-cols-8">
          {ids.map((id, i) => {
            const a = byId.get(id);
            return (
              <li
                key={id}
                draggable={!busy}
                onDragStart={() => setDragFrom(i)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (dragFrom !== null && dragFrom !== i) save(moveItem(ids, dragFrom, i));
                  setDragFrom(null);
                }}
                className="group relative"
              >
                <div className="relative aspect-square overflow-hidden bg-foreground/5">
                  {a && <Image src={publicImageUrl(a.key)} alt={a.alt} fill sizes="120px" className="object-cover" />}
                </div>
                <div className="mt-1 flex justify-between text-[10px] text-muted">
                  <button type="button" aria-label="Move earlier" disabled={busy || i === 0} onClick={() => save(moveItem(ids, i, i - 1))}>←</button>
                  <button type="button" aria-label="Remove from this grid" disabled={busy} onClick={() => save(ids.filter((x) => x !== id))} className="underline">Remove</button>
                  <button type="button" aria-label="Move later" disabled={busy || i === ids.length - 1} onClick={() => save(moveItem(ids, i, i + 1))}>→</button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-3 text-xs text-muted">
        {status === "saving" ? "Saving…" : status === "saved" ? "Saved — live on the site shortly." : ""}
        {status === "error" && <span className="text-red-700">{error}</span>}
      </p>
      {picking && (
        <AssetPicker
          assets={assets}
          category={slot.category}
          exclude={new Set(ids)}
          multiple
          onAssetSaved={onAssetSaved}
          onClose={() => setPicking(false)}
          onPick={(picked) => {
            setPicking(false);
            save(addToTop(ids, picked));
          }}
        />
      )}
    </section>
  );
}
