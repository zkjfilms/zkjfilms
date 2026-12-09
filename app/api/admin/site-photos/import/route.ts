import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { serverError } from "@/lib/galleryAdmin";
import { SITE_SLOTS } from "@/lib/siteSlots";
import { SEED_FIXED, SEED_GRIDS } from "@/lib/sitePhotosSeed";
import { measurePublicImage, planImport, runImport } from "@/lib/sitePhotosMigration";

// Imports today's hardcoded site photos into the library and fills any
// empty slots. Safe to run more than once.
export async function POST() {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  try {
    const result = await runImport(getSupabaseClient(), planImport(SEED_GRIDS, SEED_FIXED), measurePublicImage);
    for (const path of new Set(SITE_SLOTS.flatMap((s) => s.paths))) revalidatePath(path);
    return Response.json(result);
  } catch (err) {
    return serverError("Site photo import failed", err);
  }
}
