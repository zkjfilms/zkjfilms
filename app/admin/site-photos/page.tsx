import type { Metadata } from "next";
import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { listLibrary } from "@/lib/mediaAssets";
import { unfilledSlots } from "@/lib/sitePhotosMigration";
import SitePhotosEditor, { type SlotState } from "./SitePhotosEditor";

export function generateMetadata(): Metadata {
  return { title: "Admin — Site photos" };
}

export default async function AdminSitePhotosPage() {
  if (!(await requireAdmin())) return null;
  const supabase = getSupabaseClient();
  let data: {
    assets: Awaited<ReturnType<typeof listLibrary>>["assets"];
    usage: Awaited<ReturnType<typeof listLibrary>>["usage"];
    slots: Record<string, SlotState>;
    empty: string[];
  } | null = null;
  try {
    const [{ assets, usage }, placements, empty] = await Promise.all([
      listLibrary(supabase),
      supabase.from("media_placements").select("slot, asset_id, position, focal_x, focal_y, mobile_asset_id, updated_at").order("position"),
      unfilledSlots(supabase),
    ]);
    if (placements.error) throw placements.error;
    const slots: Record<string, SlotState> = {};
    for (const p of placements.data ?? []) {
      const s = (slots[p.slot] ??= { slot: p.slot, assetIds: [], focalX: p.focal_x, focalY: p.focal_y, mobileAssetId: p.mobile_asset_id });
      s.assetIds.push(p.asset_id);
    }
    data = { assets, usage, slots, empty };
  } catch (err) {
    console.error("Site photos load failed:", err);
  }
  return (
    <div className="mx-auto w-full max-w-6xl px-6 py-16 sm:px-10">
      <h1 className="mb-2 font-serif text-3xl italic text-foreground sm:text-4xl">Site photos</h1>
      <p className="mb-10 text-sm text-muted">Choose which library photos appear where. Changes go live within seconds.</p>
      {data ? (
        <SitePhotosEditor assets={data.assets} usage={data.usage} initialSlots={data.slots} emptySlots={data.empty} />
      ) : (
        <p className="text-muted">Site photos couldn&rsquo;t be loaded right now.</p>
      )}
    </div>
  );
}
