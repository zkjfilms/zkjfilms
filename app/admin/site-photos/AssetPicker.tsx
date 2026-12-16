"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { publicImageUrl } from "@/lib/media";
import { CATEGORY_LABELS, hasAlt, type MediaAsset, type MediaCategory } from "@/lib/mediaLibrary";
import AssetPanel from "../library/AssetPanel";

// Modal picker over the library. Opens filtered to the spot's category;
// photos without alt text open the alt editor instead of being picked.
export default function AssetPicker({
  assets, category, exclude, multiple, onPick, onClose, onAssetSaved,
}: {
  assets: MediaAsset[];
  category: MediaCategory;
  exclude: Set<string>;
  multiple: boolean;
  onPick: (ids: string[]) => void;
  onClose: () => void;
  onAssetSaved: (a: MediaAsset) => void;
}) {
  const [allCategories, setAllCategories] = useState(false);
  const [q, setQ] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [needsAlt, setNeedsAlt] = useState<MediaAsset | null>(null);

  // Escape closes the picker (unless the alt-text panel is open on top).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && !needsAlt) onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [needsAlt, onClose]);

  const shown = assets.filter(
    (a) =>
      !exclude.has(a.id) &&
      (allCategories || a.category === category) &&
      (!q || a.alt.toLowerCase().includes(q.toLowerCase()) || a.tags.some((t) => t.includes(q.toLowerCase()))),
  );

  function choose(a: MediaAsset) {
    if (!hasAlt(a)) {
      setNeedsAlt(a);
      return;
    }
    if (!multiple) {
      onPick([a.id]);
      return;
    }
    setChosen((c) => (c.includes(a.id) ? c.filter((id) => id !== a.id) : [...c, a.id]));
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/50 p-6" role="dialog" aria-modal="true">
      <div className="w-full max-w-5xl bg-background p-6">
        <div className="sticky top-0 z-10 -mx-6 -mt-6 mb-4 flex flex-wrap items-center gap-4 border-b border-border bg-background px-6 py-4 text-sm">
          <p className="text-xs uppercase tracking-[0.2em] text-muted">
            {allCategories ? "All photos" : CATEGORY_LABELS[category]}
          </p>
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={allCategories} onChange={(e) => setAllCategories(e.target.checked)} /> All photos
          </label>
          <input placeholder="Search alt or tag" value={q} onChange={(e) => setQ(e.target.value)} className="border border-border bg-background px-2 py-1" />
          <span className="ml-auto flex gap-4">
            {multiple && (
              <button type="button" disabled={chosen.length === 0} onClick={() => onPick(chosen)}
                className="border border-foreground px-4 py-1 text-xs uppercase tracking-[0.15em] disabled:opacity-50">
                {chosen.length === 0 ? "Add" : `Add ${chosen.length} photo${chosen.length === 1 ? "" : "s"}`}
              </button>
            )}
            <button type="button" onClick={onClose} className="text-xs uppercase tracking-[0.15em] text-muted underline">Cancel</button>
          </span>
        </div>
        <p className="mb-3 text-xs text-muted">
          {multiple
            ? "Click photos to select them (click again to unselect), then press Add. They go to the front of this spot."
            : "Click a photo to use it here."}{" "}
          Photos marked “Add alt” need alt text first.
        </p>
        {shown.length === 0 ? (
          <p className="text-sm text-muted">No photos here yet — upload or promote some, or tick “All photos”.</p>
        ) : (
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-7">
            {shown.map((a) => (
              <li key={a.id}>
                <button type="button" onClick={() => choose(a)}
                  className={`relative block aspect-square w-full overflow-hidden border-4 ${chosen.includes(a.id) ? "border-accent" : "border-transparent hover:border-border"}`}>
                  <Image src={publicImageUrl(a.key)} alt={a.alt} fill sizes="160px" className="object-cover" />
                  {chosen.includes(a.id) && (
                    <span className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-accent text-xs text-white">
                      {chosen.indexOf(a.id) + 1}
                    </span>
                  )}
                  {!hasAlt(a) && <span className="absolute bottom-1 left-1 bg-red-700 px-1 text-[10px] text-white">Add alt</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {needsAlt && (
        <AssetPanel
          key={needsAlt.id}
          asset={needsAlt}
          usedIn={[]}
          onSaved={(saved) => {
            onAssetSaved(saved);
            if (hasAlt(saved)) setNeedsAlt(null);
          }}
          onClose={() => setNeedsAlt(null)}
        />
      )}
    </div>
  );
}
