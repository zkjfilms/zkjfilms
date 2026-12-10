// Server-side data layer for the site media library. Every new photo goes
// through createLibraryAsset: process → upload → insert, deleting the
// uploaded object if the insert fails so no orphan files are left behind.
import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  MEDIA_ASSET_COLUMNS, applyTagEdit, normalizeTags,
  type MediaAsset, type MediaCategory,
} from "@/lib/mediaLibrary";
import { processForLibrary } from "@/lib/mediaProcessing";
import { deleteLibraryObject, isLibraryKey, newLibraryKey, putLibraryObject } from "@/lib/mediaStorage";
import { getSlot } from "@/lib/siteSlots";

export type AssetSource = {
  galleryId: string;
  bookingId: string | null;
  filename: string;
  clientName: string;
  overrideName: string | null;
};

export async function createLibraryAsset(
  supabase: SupabaseClient,
  input: { original: Buffer; category: MediaCategory; alt?: string; tags?: string[]; source?: AssetSource },
): Promise<MediaAsset> {
  const processed = await processForLibrary(input.original);
  const key = newLibraryKey();
  await putLibraryObject(key, processed.body);
  const s = input.source;
  const { data, error } = await supabase
    .from("media_assets")
    .insert({
      key,
      width: processed.width,
      height: processed.height,
      alt: (input.alt ?? "").trim(),
      category: input.category,
      tags: normalizeTags(input.tags ?? []),
      source_gallery_id: s?.galleryId ?? null,
      source_booking_id: s?.bookingId ?? null,
      source_filename: s?.filename ?? null,
      source_client_name: s?.clientName ?? null,
      release_override_at: s?.overrideName ? new Date().toISOString() : null,
      release_override_name: s?.overrideName ?? null,
    })
    .select(MEDIA_ASSET_COLUMNS)
    .single();
  if (error || !data) {
    await deleteLibraryObject(key).catch((err) => console.error("Orphan library object cleanup failed:", key, err));
    throw error ?? new Error("Library insert returned no row.");
  }
  return data as MediaAsset;
}

export function usageByAsset(
  rows: { slot: string; asset_id: string; mobile_asset_id: string | null }[],
): Record<string, string[]> {
  const usage: Record<string, string[]> = {};
  const add = (id: string, label: string) => (usage[id] ??= []).push(label);
  for (const r of rows) {
    const label = getSlot(r.slot)?.label ?? r.slot;
    add(r.asset_id, label);
    if (r.mobile_asset_id) add(r.mobile_asset_id, `${label} (phone)`);
  }
  return usage;
}

export async function listLibrary(
  supabase: SupabaseClient,
): Promise<{ assets: MediaAsset[]; usage: Record<string, string[]> }> {
  const [assets, placements] = await Promise.all([
    supabase.from("media_assets").select(MEDIA_ASSET_COLUMNS).order("created_at", { ascending: false }),
    supabase.from("media_placements").select("slot, asset_id, mobile_asset_id"),
  ]);
  if (assets.error) throw assets.error;
  if (placements.error) throw placements.error;
  return { assets: (assets.data ?? []) as MediaAsset[], usage: usageByAsset(placements.data ?? []) };
}

// Slot keys that use any of these assets (desktop or phone image).
export async function slotsUsingAssets(supabase: SupabaseClient, ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const list = ids.join(",");
  const { data, error } = await supabase
    .from("media_placements")
    .select("slot")
    .or(`asset_id.in.(${list}),mobile_asset_id.in.(${list})`);
  if (error) throw error;
  return [...new Set((data ?? []).map((r: { slot: string }) => r.slot))];
}

// Public paths to revalidate after editing these assets (deduped).
export async function pathsUsingAssets(supabase: SupabaseClient, ids: string[]): Promise<string[]> {
  const slots = await slotsUsingAssets(supabase, ids);
  return [...new Set(slots.flatMap((s) => getSlot(s)?.paths ?? []))];
}

// Refresh the public pages that show these photos. Best-effort: the edit is
// already saved, so a failure here is logged (pages catch up within the ISR
// window) instead of turning a successful save into an error.
export async function revalidateAssetPages(supabase: SupabaseClient, ids: string[]): Promise<void> {
  try {
    for (const path of await pathsUsingAssets(supabase, ids)) revalidatePath(path);
  } catch (err) {
    console.error("Library revalidation failed", err);
  }
}

export async function updateLibraryAsset(
  supabase: SupabaseClient,
  id: string,
  patch: { alt?: string; category?: MediaCategory; tags?: string[] },
): Promise<MediaAsset | null> {
  const update: Record<string, unknown> = {};
  if (patch.alt !== undefined) update.alt = patch.alt.trim();
  if (patch.category !== undefined) update.category = patch.category;
  if (patch.tags !== undefined) update.tags = normalizeTags(patch.tags);
  const { data, error } = await supabase
    .from("media_assets")
    .update(update)
    .eq("id", id)
    .select(MEDIA_ASSET_COLUMNS)
    .maybeSingle();
  if (error) throw error;
  return (data as MediaAsset | null) ?? null;
}

export async function bulkEditAssets(
  supabase: SupabaseClient,
  ids: string[],
  edit: { category?: MediaCategory; addTags?: string[]; removeTags?: string[] },
): Promise<number> {
  const { data, error } = await supabase.from("media_assets").select("id, tags").in("id", ids);
  if (error) throw error;
  const rows = (data ?? []) as { id: string; tags: string[] }[];
  for (const row of rows) {
    const update: Record<string, unknown> = {};
    if (edit.category) update.category = edit.category;
    if (edit.addTags?.length || edit.removeTags?.length) {
      update.tags = applyTagEdit(row.tags, edit.addTags ?? [], edit.removeTags ?? []);
    }
    const res = await supabase.from("media_assets").update(update).eq("id", row.id);
    if (res.error) throw res.error;
  }
  return rows.length;
}

export async function deleteLibraryAsset(
  supabase: SupabaseClient,
  id: string,
): Promise<{ ok: true } | { ok: false; usedIn: string[] } | { ok: false; notFound: true }> {
  const { data: asset, error } = await supabase.from("media_assets").select("id, key").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!asset) return { ok: false, notFound: true };
  const { data: placements, error: pErr } = await supabase
    .from("media_placements")
    .select("slot, asset_id, mobile_asset_id")
    .or(`asset_id.eq.${id},mobile_asset_id.eq.${id}`);
  if (pErr) throw pErr;
  const usedIn = usageByAsset(placements ?? [])[id] ?? [];
  if (usedIn.length > 0) return { ok: false, usedIn };
  const del = await supabase.from("media_assets").delete().eq("id", id);
  if (del.error) {
    // 23503 = foreign key violation: placed between our check and the delete.
    if (del.error.code === "23503") return { ok: false, usedIn: ["a spot on the site"] };
    throw del.error;
  }
  // Migrated legacy keys (hero.jpg, headshots/…) are left in the bucket.
  if (isLibraryKey(asset.key)) {
    await deleteLibraryObject(asset.key).catch((err) => console.error("Library object delete failed:", asset.key, err));
  }
  return { ok: true };
}
