"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { adminApi } from "@/lib/browserUpload";
import type { MediaAsset } from "@/lib/mediaLibrary";
import { slotsByPage } from "@/lib/siteSlots";
import FixedSlotEditor from "./FixedSlotEditor";
import GridSlotEditor from "./GridSlotEditor";

export type SlotState = { slot: string; assetIds: string[]; focalX: number; focalY: number; mobileAssetId: string | null };

export default function SitePhotosEditor({
  assets: assetsProp, initialSlots, emptySlots,
}: {
  assets: MediaAsset[];
  usage: Record<string, string[]>;
  initialSlots: Record<string, SlotState>;
  emptySlots: string[];
}) {
  const router = useRouter();
  const [edited, setEdited] = useState<Record<string, MediaAsset>>({});
  const assets = assetsProp.map((a) => edited[a.id] ?? a);
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState("");
  const onAssetSaved = (a: MediaAsset) => setEdited((e) => ({ ...e, [a.id]: a }));

  async function runImport() {
    setImporting(true);
    setImportMessage("");
    try {
      const r = await adminApi<{ assetsAdded: number; gridsFilled: number; fixedFilled: number }>("/api/admin/site-photos/import", {});
      setImportMessage(`Imported ${r.assetsAdded} photos; filled ${r.gridsFilled} galleries and ${r.fixedFilled} fixed spots.`);
      router.refresh();
    } catch (err) {
      setImportMessage(err instanceof Error ? err.message : "Import failed.");
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="space-y-12">
      {emptySlots.length > 0 && (
        <div className="border border-accent p-5 text-sm">
          <p className="text-foreground">{emptySlots.length} spots have no photos yet.</p>
          <p className="mt-1 text-muted">Import fills empty spots with the photos the site used before the library. It never changes spots you&rsquo;ve already set.</p>
          <button type="button" disabled={importing} onClick={runImport}
            className="mt-3 border border-foreground px-5 py-2 text-xs uppercase tracking-[0.2em] hover:bg-foreground hover:text-background disabled:opacity-50">
            {importing ? "Importing…" : "Import current site photos"}
          </button>
          {importMessage && <p className="mt-2 text-muted">{importMessage}</p>}
        </div>
      )}
      {slotsByPage().map(({ page, slots }) => (
        <section key={page}>
          <h2 className="mb-4 font-serif text-2xl italic text-foreground">{page}</h2>
          <div className="space-y-6">
            {slots.map((slot) =>
              slot.kind === "grid" ? (
                <GridSlotEditor
                  key={`${slot.key}:${(initialSlots[slot.key]?.assetIds ?? []).join(",")}`}
                  slot={slot}
                  initialIds={initialSlots[slot.key]?.assetIds ?? []}
                  assets={assets}
                  onAssetSaved={onAssetSaved}
                />
              ) : (
                <FixedSlotEditor
                  key={`${slot.key}:${initialSlots[slot.key]?.assetIds[0] ?? ""}:${initialSlots[slot.key]?.mobileAssetId ?? ""}:${initialSlots[slot.key]?.focalX ?? ""}:${initialSlots[slot.key]?.focalY ?? ""}`}
                  slot={slot}
                  initial={initialSlots[slot.key]}
                  assets={assets}
                  onAssetSaved={onAssetSaved}
                />
              ),
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
