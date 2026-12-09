// Public-site reads of library photos placed in slots (lib/siteSlots.ts).
// Errors are thrown, not swallowed: pages use ISR (revalidate = 300), and
// a throw during background revalidation keeps the last good page instead
// of caching an empty grid.
import { cache } from "react";
import { publicImageUrl } from "@/lib/media";
import { focalToObjectPosition } from "@/lib/mediaLibrary";
import type { FixedSlotKey, GridSlotKey } from "@/lib/siteSlots";
import type { FixedPhoto, MasonryPhoto } from "@/lib/sitePhotoTypes";
import { getSupabaseClient } from "@/lib/supabase";

type AssetLite = { key: string; width: number; height: number; alt: string };
export type GridRow = { position: number; asset: AssetLite | null };
export type FixedRow = { focal_x: number; focal_y: number; asset: AssetLite | null; mobile: AssetLite | null };

const ASSET = "key, width, height, alt";

export function toMasonryPhotos(rows: GridRow[]): MasonryPhoto[] {
  return [...rows]
    .sort((x, y) => x.position - y.position)
    .flatMap((r) =>
      r.asset
        ? [{ key: r.asset.key, width: r.asset.width, height: r.asset.height, alt: r.asset.alt, src: publicImageUrl(r.asset.key) }]
        : [],
    );
}

export function toFixedPhoto(row: FixedRow & { asset: AssetLite }): FixedPhoto {
  const { asset, mobile } = row;
  return {
    key: asset.key,
    src: publicImageUrl(asset.key),
    alt: asset.alt,
    width: asset.width,
    height: asset.height,
    focal: { x: row.focal_x, y: row.focal_y },
    objectPosition: focalToObjectPosition(row.focal_x, row.focal_y),
    mobile: mobile
      ? { src: publicImageUrl(mobile.key), alt: mobile.alt, width: mobile.width, height: mobile.height }
      : null,
  };
}

export const getGrid = cache(async (slot: GridSlotKey): Promise<MasonryPhoto[]> => {
  const { data, error } = await getSupabaseClient()
    .from("media_placements")
    .select(`position, asset:media_assets!media_placements_asset_id_fkey(${ASSET})`)
    .eq("slot", slot)
    .order("position", { ascending: true });
  if (error) throw error;
  return toMasonryPhotos((data ?? []) as unknown as GridRow[]);
});

export const getFixed = cache(async (slot: FixedSlotKey): Promise<FixedPhoto | null> => {
  const { data, error } = await getSupabaseClient()
    .from("media_placements")
    .select(
      `focal_x, focal_y, asset:media_assets!media_placements_asset_id_fkey(${ASSET}), mobile:media_assets!media_placements_mobile_asset_id_fkey(${ASSET})`,
    )
    .eq("slot", slot)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  const row = data as unknown as FixedRow | null;
  if (!row?.asset) {
    console.error(`Site photo slot ${slot} is empty.`);
    return null;
  }
  return toFixedPhoto(row as FixedRow & { asset: AssetLite });
});

// Home-page service cards are a 4:5 portrait crop: prefer the slot's phone
// image (already portrait), otherwise the main image framed by its focal point.
export function cardImage(photo: FixedPhoto | null): { src: string; alt: string; position?: string } | null {
  if (!photo) return null;
  if (photo.mobile) return { src: photo.mobile.src, alt: photo.mobile.alt };
  return { src: photo.src, alt: photo.alt, position: photo.objectPosition };
}
