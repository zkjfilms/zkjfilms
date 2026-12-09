"use client";

import Image from "next/image";
import { useMemo, useState } from "react";
import { adminApi } from "@/lib/browserUpload";
import { publicImageUrl } from "@/lib/media";
import {
  CATEGORY_LABELS, MEDIA_CATEGORIES, hasAlt, normalizeTags,
  type MediaAsset, type MediaCategory,
} from "@/lib/mediaLibrary";
import AssetPanel from "./AssetPanel";
import LibraryUploader from "./LibraryUploader";

type Filters = { category: MediaCategory | ""; tag: string; source: "" | "gallery" | "direct"; unplaced: boolean; missingAlt: boolean; q: string };

export default function LibraryManager({ initialAssets, usage }: { initialAssets: MediaAsset[]; usage: Record<string, string[]> }) {
  const [assets, setAssets] = useState(initialAssets);
  const [filters, setFilters] = useState<Filters>({ category: "", tag: "", source: "", unplaced: false, missingAlt: false, q: "" });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const [bulkCategory, setBulkCategory] = useState<MediaCategory | "">("");
  const [bulkTags, setBulkTags] = useState("");
  const [message, setMessage] = useState("");

  const allTags = useMemo(() => [...new Set(assets.flatMap((a) => a.tags))].sort(), [assets]);
  const shown = assets.filter((a) =>
    (!filters.category || a.category === filters.category) &&
    (!filters.tag || a.tags.includes(filters.tag)) &&
    (!filters.source || (filters.source === "gallery") === (a.source_gallery_id !== null || a.source_client_name !== null)) &&
    (!filters.unplaced || !(usage[a.id]?.length)) &&
    (!filters.missingAlt || !hasAlt(a)) &&
    (!filters.q || a.alt.toLowerCase().includes(filters.q.toLowerCase())),
  );
  const open = assets.find((a) => a.id === openId) ?? null;
  const replace = (next: MediaAsset) => setAssets((list) => list.map((a) => (a.id === next.id ? next : a)));

  function toggle(id: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function applyBulk(removeTags: boolean) {
    setMessage("");
    const tags = normalizeTags(bulkTags.split(","));
    try {
      await adminApi("/api/admin/library/bulk", {
        ids: [...selected],
        ...(bulkCategory ? { category: bulkCategory } : {}),
        ...(removeTags ? { removeTags: tags } : { addTags: tags }),
      });
      setAssets((list) =>
        list.map((a) => {
          if (!selected.has(a.id)) return a;
          const nextTags = removeTags ? a.tags.filter((t) => !tags.includes(t)) : normalizeTags([...a.tags, ...tags]);
          return { ...a, category: bulkCategory || a.category, tags: nextTags };
        }),
      );
      setMessage(`Updated ${selected.size}.`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Couldn’t update.");
    }
  }

  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setFilters((f) => ({ ...f, [k]: v }));

  return (
    <div className="space-y-8">
      <LibraryUploader onAdded={(a) => setAssets((list) => [a, ...list])} />

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <select value={filters.category} onChange={(e) => set("category", e.target.value as MediaCategory | "")} className="border border-border bg-background px-2 py-1">
          <option value="">All categories</option>
          {MEDIA_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
        </select>
        <select value={filters.tag} onChange={(e) => set("tag", e.target.value)} className="border border-border bg-background px-2 py-1">
          <option value="">Any tag</option>
          {allTags.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <select value={filters.source} onChange={(e) => set("source", e.target.value as Filters["source"])} className="border border-border bg-background px-2 py-1">
          <option value="">Any source</option>
          <option value="gallery">From a client gallery</option>
          <option value="direct">Direct / original</option>
        </select>
        <label className="flex items-center gap-1"><input type="checkbox" checked={filters.unplaced} onChange={(e) => set("unplaced", e.target.checked)} /> Not placed</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={filters.missingAlt} onChange={(e) => set("missingAlt", e.target.checked)} /> Missing alt</label>
        <input placeholder="Search alt text" value={filters.q} onChange={(e) => set("q", e.target.value)} className="border border-border bg-background px-2 py-1" />
        <span className="text-muted">{shown.length} of {assets.length}</span>
      </div>

      <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
        {shown.map((a) => (
          <li key={a.id} className="relative">
            <button type="button" onClick={() => setOpenId(a.id)} className="relative block aspect-square w-full overflow-hidden bg-foreground/5">
              <Image src={publicImageUrl(a.key)} alt={a.alt} fill sizes="200px" className="object-cover" />
              {!hasAlt(a) && <span className="absolute bottom-1 left-1 bg-red-700 px-1 text-[10px] text-white">No alt</span>}
              {usage[a.id]?.length ? <span className="absolute bottom-1 right-1 bg-background/90 px-1 text-[10px]">On site</span> : null}
            </button>
            <input
              type="checkbox"
              aria-label="Select"
              checked={selected.has(a.id)}
              onChange={() => toggle(a.id)}
              className="absolute left-1 top-1 h-4 w-4"
            />
          </li>
        ))}
      </ul>

      {selected.size > 0 && (
        <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-3 border border-foreground bg-background p-4 text-sm shadow-lg">
          <span>{selected.size} selected</span>
          <select value={bulkCategory} onChange={(e) => setBulkCategory(e.target.value as MediaCategory | "")} className="border border-border bg-background px-2 py-1">
            <option value="">Keep category</option>
            {MEDIA_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
          </select>
          <input placeholder="tags, comma-separated" value={bulkTags} onChange={(e) => setBulkTags(e.target.value)} className="border border-border bg-background px-2 py-1" />
          <button type="button" onClick={() => applyBulk(false)} className="text-xs uppercase tracking-[0.15em] underline">Apply / add tags</button>
          <button type="button" onClick={() => applyBulk(true)} className="text-xs uppercase tracking-[0.15em] underline">Remove tags</button>
          <button type="button" onClick={() => setSelected(new Set())} className="text-xs uppercase tracking-[0.15em] text-muted underline">Clear</button>
        </div>
      )}
      {message && <p className="text-sm text-muted">{message}</p>}

      {open && (
        <AssetPanel
          key={open.id}
          asset={open}
          usedIn={usage[open.id] ?? []}
          onSaved={replace}
          onDeleted={(id) => {
            setAssets((list) => list.filter((a) => a.id !== id));
            setOpenId(null);
          }}
          onClose={() => setOpenId(null)}
        />
      )}
    </div>
  );
}
