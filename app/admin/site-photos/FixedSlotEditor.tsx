"use client";

/* eslint-disable @next/next/no-img-element -- click target needs the raw rendered box */

import Image from "next/image";
import { useState, type MouseEvent } from "react";
import { adminApi } from "@/lib/browserUpload";
import { publicImageUrl } from "@/lib/media";
import { clampFocal, focalToObjectPosition, type MediaAsset } from "@/lib/mediaLibrary";
import type { SlotDef } from "@/lib/siteSlots";
import AssetPicker from "./AssetPicker";
import type { SlotState } from "./SitePhotosEditor";

// One fixed spot: Replace (never empty), click to set the focal point with
// a desktop + phone preview, and an optional separate phone image.
export default function FixedSlotEditor({
  slot, initial, assets, onAssetSaved,
}: {
  slot: SlotDef;
  initial: SlotState | undefined;
  assets: MediaAsset[];
  onAssetSaved: (a: MediaAsset) => void;
}) {
  const [assetId, setAssetId] = useState(initial?.assetIds[0] ?? null);
  const [focal, setFocal] = useState({ x: initial?.focalX ?? 50, y: initial?.focalY ?? 50 });
  const [mobileId, setMobileId] = useState<string | null>(initial?.mobileAssetId ?? null);
  const [picking, setPicking] = useState<"main" | "mobile" | null>(null);
  const [status, setStatus] = useState("");
  const byId = new Map(assets.map((a) => [a.id, a]));
  const asset = assetId ? byId.get(assetId) : undefined;
  const mobile = mobileId ? byId.get(mobileId) : undefined;
  const position = focalToObjectPosition(focal.x, focal.y);

  function pickFocal(e: MouseEvent<HTMLImageElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    setFocal({ x: clampFocal(((e.clientX - r.left) / r.width) * 100), y: clampFocal(((e.clientY - r.top) / r.height) * 100) });
  }

  async function save(next: { assetId: string; focal: { x: number; y: number }; mobileId: string | null }) {
    setStatus("Saving…");
    try {
      await adminApi("/api/admin/site-photos/fixed", {
        slot: slot.key, assetId: next.assetId, focalX: next.focal.x, focalY: next.focal.y, mobileAssetId: next.mobileId,
      }, "PUT");
      setStatus("Saved — live on the site shortly.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Couldn’t save.");
    }
  }

  return (
    <section className="border border-border p-5">
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <h3 className="text-sm text-foreground">{slot.label}</h3>
        <span className="ml-auto flex gap-4 text-xs uppercase tracking-[0.15em]">
          <button type="button" onClick={() => setPicking("main")} className="underline">{asset ? "Replace" : "Choose photo"}</button>
        </span>
      </div>
      {!asset ? (
        <p className="text-sm text-muted">No photo yet.</p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1fr_auto]">
          <div>
            <p className="mb-2 text-xs text-muted">Click the subject to set the focal point.</p>
            <div className="relative inline-block">
              <img src={publicImageUrl(asset.key)} alt={asset.alt} onClick={pickFocal} className="max-h-80 w-auto cursor-crosshair" />
              <span aria-hidden className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow"
                style={{ left: `${focal.x}%`, top: `${focal.y}%` }} />
            </div>
          </div>
          <div className="flex gap-4">
            <figure>
              <div className="relative h-36 w-64 overflow-hidden bg-foreground/5">
                <Image src={publicImageUrl(asset.key)} alt="" fill sizes="256px" className="object-cover" style={{ objectPosition: position }} />
              </div>
              <figcaption className="mt-1 text-[10px] text-muted">Desktop</figcaption>
            </figure>
            <figure>
              <div className="relative h-36 w-20 overflow-hidden bg-foreground/5">
                <Image src={publicImageUrl((mobile ?? asset).key)} alt="" fill sizes="80px" className="object-cover"
                  style={{ objectPosition: mobile ? undefined : position }} />
              </div>
              <figcaption className="mt-1 text-[10px] text-muted">Phone</figcaption>
            </figure>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs uppercase tracking-[0.15em] lg:col-span-2">
            <button type="button" onClick={() => save({ assetId: asset.id, focal, mobileId })}
              className="border border-foreground px-4 py-2 hover:bg-foreground hover:text-background">Save focal point</button>
            <button type="button" onClick={() => setPicking("mobile")} className="underline">
              {mobile ? "Change phone image" : "Use a separate phone image"}
            </button>
            {mobile && (
              <button type="button" onClick={() => { setMobileId(null); save({ assetId: asset.id, focal, mobileId: null }); }} className="underline">
                Remove phone image
              </button>
            )}
            <span className="normal-case tracking-normal text-muted">{status}</span>
          </div>
        </div>
      )}
      {picking && (
        <AssetPicker
          assets={assets}
          category={slot.category}
          exclude={new Set([assetId, mobileId].filter((x): x is string => !!x))}
          multiple={false}
          onAssetSaved={onAssetSaved}
          onClose={() => setPicking(null)}
          onPick={([id]) => {
            const which = picking;
            setPicking(null);
            if (which === "main") {
              const nextFocal = { x: 50, y: 50 };
              setAssetId(id);
              setFocal(nextFocal);
              save({ assetId: id, focal: nextFocal, mobileId });
            } else if (assetId) {
              setMobileId(id);
              save({ assetId, focal, mobileId: id });
            }
          }}
        />
      )}
    </section>
  );
}
