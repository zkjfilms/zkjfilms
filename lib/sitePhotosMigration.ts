// One-time import of today's hardcoded site photos into the library
// (Admin → Site photos → "Import current site photos"). Idempotent: assets
// are matched by key, and only EMPTY slots are filled, so re-running never
// overwrites the owner's edits.
import sharp from "sharp";
import type { SupabaseClient } from "@supabase/supabase-js";
import { publicImageUrl } from "@/lib/media";
import type { MediaCategory } from "@/lib/mediaLibrary";
import { SITE_SLOTS } from "@/lib/siteSlots";
import type { SeedFixed, SeedGrid } from "@/lib/sitePhotosSeed";

export type PlannedAsset = { key: string; alt: string; category: MediaCategory; width: number | null; height: number | null };
export type ImportPlan = {
  assets: PlannedAsset[];
  grids: { slot: string; keys: string[] }[];
  fixed: { slot: string; key: string; focalX: number; focalY: number; mobileKey: string | null }[];
};

export function planImport(grids: SeedGrid[], fixed: SeedFixed[]): ImportPlan {
  const assets = new Map<string, PlannedAsset>();
  const note = (key: string, alt: string, category: MediaCategory, width?: number, height?: number) => {
    const existing = assets.get(key);
    if (!existing) {
      assets.set(key, { key, alt: alt.trim(), category, width: width ?? null, height: height ?? null });
      return;
    }
    if (!existing.alt && alt.trim()) existing.alt = alt.trim();
    if (existing.width === null && width && height) {
      existing.width = width;
      existing.height = height;
    }
  };
  for (const g of grids) for (const p of g.photos) note(p.key, p.alt, g.category, p.width, p.height);
  for (const f of fixed) {
    note(f.key, f.alt, f.category, f.width, f.height);
    if (f.mobileKey) note(f.mobileKey, "", f.category);
  }
  // Phone crops share their main image's alt.
  for (const f of fixed) {
    const mobile = f.mobileKey ? assets.get(f.mobileKey) : undefined;
    if (mobile && !mobile.alt) mobile.alt = assets.get(f.key)!.alt;
  }
  return {
    assets: [...assets.values()],
    grids: grids.map((g) => ({ slot: g.slot, keys: g.photos.map((p) => p.key) })),
    fixed: fixed.map((f) => ({ slot: f.slot, key: f.key, focalX: f.focalX, focalY: f.focalY, mobileKey: f.mobileKey ?? null })),
  };
}

export async function measurePublicImage(key: string): Promise<{ width: number; height: number }> {
  const res = await fetch(publicImageUrl(key));
  if (!res.ok) throw new Error(`Couldn't fetch ${key} (${res.status}).`);
  const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
  if (!meta.width || !meta.height) throw new Error(`Couldn't read the size of ${key}.`);
  // EXIF orientations 5–8 are rotated 90°, so the displayed size is swapped.
  const rotated = (meta.orientation ?? 1) >= 5;
  return rotated ? { width: meta.height, height: meta.width } : { width: meta.width, height: meta.height };
}

export async function unfilledSlots(supabase: SupabaseClient): Promise<string[]> {
  const { data, error } = await supabase.from("media_placements").select("slot");
  if (error) throw error;
  const filled = new Set((data ?? []).map((r) => r.slot as string));
  return SITE_SLOTS.map((s) => s.key).filter((k) => !filled.has(k));
}

export async function runImport(
  supabase: SupabaseClient,
  plan: ImportPlan,
  measure: (key: string) => Promise<{ width: number; height: number }>,
): Promise<{ assetsAdded: number; gridsFilled: number; fixedFilled: number }> {
  const keys = plan.assets.map((a) => a.key);
  const existing = await supabase.from("media_assets").select("id, key").in("key", keys);
  if (existing.error) throw existing.error;
  const have = new Set((existing.data ?? []).map((r) => r.key as string));

  const toInsert: { key: string; alt: string; category: MediaCategory; width: number; height: number }[] = [];
  for (const a of plan.assets.filter((x) => !have.has(x.key))) {
    const size = a.width && a.height ? { width: a.width, height: a.height } : await measure(a.key);
    toInsert.push({ key: a.key, alt: a.alt, category: a.category, width: size.width, height: size.height });
  }
  if (toInsert.length > 0) {
    const ins = await supabase.from("media_assets").upsert(toInsert, { onConflict: "key", ignoreDuplicates: true });
    if (ins.error) throw ins.error;
  }

  const all = await supabase.from("media_assets").select("id, key").in("key", keys);
  if (all.error) throw all.error;
  const idByKey = new Map((all.data ?? []).map((r) => [r.key as string, r.id as string]));
  const empty = new Set(await unfilledSlots(supabase));

  let gridsFilled = 0;
  for (const g of plan.grids) {
    if (!empty.has(g.slot)) continue;
    const ids = g.keys.map((k) => idByKey.get(k)!);
    const rpc = await supabase.rpc("set_grid_order", { p_slot: g.slot, p_asset_ids: ids });
    if (rpc.error) throw rpc.error;
    gridsFilled += 1;
  }

  let fixedFilled = 0;
  for (const f of plan.fixed) {
    if (!empty.has(f.slot)) continue;
    const ins = await supabase.from("media_placements").insert({
      slot: f.slot,
      asset_id: idByKey.get(f.key)!,
      position: 0,
      focal_x: f.focalX,
      focal_y: f.focalY,
      mobile_asset_id: f.mobileKey ? idByKey.get(f.mobileKey)! : null,
    });
    if (ins.error) throw ins.error;
    fixedFilled += 1;
  }

  return { assetsAdded: toInsert.length, gridsFilled, fixedFilled };
}
