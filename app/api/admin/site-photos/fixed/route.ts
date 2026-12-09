import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { serverError } from "@/lib/galleryAdmin";
import { hasAlt } from "@/lib/mediaLibrary";
import { getSlot } from "@/lib/siteSlots";
import { validateFixedSave } from "@/lib/sitePhotoSaves";

// Body: { slot, assetId, focalX, focalY, mobileAssetId|null }. Fixed spots
// are only ever replaced, never emptied.
export async function PUT(request: Request) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const v = validateFixedSave(await request.json().catch(() => null));
  if (!v.ok) return Response.json({ error: v.error }, { status: 400 });
  const supabase = getSupabaseClient();
  try {
    const ids = [v.assetId, ...(v.mobileAssetId ? [v.mobileAssetId] : [])];
    const { data, error } = await supabase.from("media_assets").select("id, alt").in("id", ids);
    if (error) throw error;
    if ((data ?? []).length !== new Set(ids).size) {
      return Response.json({ error: "A photo is no longer in the library." }, { status: 400 });
    }
    if ((data ?? []).some((a) => !hasAlt(a as { alt: string }))) {
      return Response.json({ error: "Every photo needs alt text before it goes on the site." }, { status: 400 });
    }
    const row = {
      asset_id: v.assetId,
      focal_x: v.focalX,
      focal_y: v.focalY,
      mobile_asset_id: v.mobileAssetId,
      updated_at: new Date().toISOString(),
    };
    const existing = await supabase.from("media_placements").select("id").eq("slot", v.slot);
    if (existing.error) throw existing.error;
    const [first, ...extra] = existing.data ?? [];
    if (first) {
      const upd = await supabase.from("media_placements").update(row).eq("id", first.id);
      if (upd.error) throw upd.error;
      // A race could have left a second row; the newest is what pages read,
      // so drop any extras to keep exactly one.
      if (extra.length > 0) {
        const del = await supabase.from("media_placements").delete().in("id", extra.map((r) => r.id));
        if (del.error) throw del.error;
      }
    } else {
      const ins = await supabase.from("media_placements").insert({ slot: v.slot, position: 0, ...row });
      if (ins.error) throw ins.error;
    }
    for (const path of getSlot(v.slot)!.paths) revalidatePath(path);
    return Response.json({ ok: true });
  } catch (err) {
    return serverError("Fixed spot save failed", err);
  }
}
