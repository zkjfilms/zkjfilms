import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { serverError } from "@/lib/galleryAdmin";
import { bulkEditAssets, pathsUsingAssets } from "@/lib/mediaAssets";
import { isMediaCategory, type MediaCategory } from "@/lib/mediaLibrary";
import { isUuid } from "@/lib/relations";

const strings = (v: unknown): string[] | null =>
  v === undefined ? [] : Array.isArray(v) && v.every((t) => typeof t === "string") ? v : null;

// Body: { ids, category?, addTags?, removeTags? }.
export async function POST(request: Request) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const ids = Array.isArray(b.ids) ? b.ids : [];
  const addTags = strings(b.addTags);
  const removeTags = strings(b.removeTags);
  let category: MediaCategory | undefined;
  if (b.category !== undefined) {
    if (!isMediaCategory(b.category)) return Response.json({ error: "Invalid request." }, { status: 400 });
    category = b.category;
  }
  if (
    ids.length === 0 || ids.length > 500 || !ids.every((id) => isUuid(id)) || !addTags || !removeTags
  ) {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
  try {
    const supabase = getSupabaseClient();
    const updated = await bulkEditAssets(supabase, ids, { category, addTags, removeTags });
    for (const path of await pathsUsingAssets(supabase, ids)) revalidatePath(path);
    return Response.json({ updated });
  } catch (err) {
    return serverError("Library bulk edit failed", err);
  }
}
