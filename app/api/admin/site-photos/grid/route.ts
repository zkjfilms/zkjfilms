import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { serverError } from "@/lib/galleryAdmin";
import { hasAlt } from "@/lib/mediaLibrary";
import { getSlot } from "@/lib/siteSlots";
import { validateGridSave } from "@/lib/sitePhotoSaves";

// Body: { slot, assetIds } — the grid's complete new order.
export async function PUT(request: Request) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const v = validateGridSave(await request.json().catch(() => null));
  if (!v.ok) return Response.json({ error: v.error }, { status: 400 });
  const supabase = getSupabaseClient();
  try {
    if (v.assetIds.length > 0) {
      const { data, error } = await supabase.from("media_assets").select("id, alt").in("id", v.assetIds);
      if (error) throw error;
      if ((data ?? []).length !== v.assetIds.length) {
        return Response.json({ error: "A photo is no longer in the library." }, { status: 400 });
      }
      if ((data ?? []).some((a) => !hasAlt(a as { alt: string }))) {
        return Response.json({ error: "Every photo needs alt text before it goes on the site." }, { status: 400 });
      }
    }
    const rpc = await supabase.rpc("set_grid_order", { p_slot: v.slot, p_asset_ids: v.assetIds });
    if (rpc.error) throw rpc.error;
    for (const path of getSlot(v.slot)!.paths) revalidatePath(path);
    return Response.json({ ok: true });
  } catch (err) {
    return serverError("Grid save failed", err);
  }
}
