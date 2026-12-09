import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { serverError } from "@/lib/galleryAdmin";
import { deleteLibraryAsset, pathsUsingAssets, slotsUsingAssets, updateLibraryAsset } from "@/lib/mediaAssets";
import { isMediaCategory, type MediaCategory } from "@/lib/mediaLibrary";
import { isUuid } from "@/lib/relations";

type Params = { params: Promise<{ id: string }> };

const MAX_ALT = 400;

// Body: any of { alt, category, tags }.
export async function PATCH(request: Request, { params }: Params) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { id } = await params;
  if (!isUuid(id)) return Response.json({ error: "Not found." }, { status: 404 });
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const patch: { alt?: string; category?: MediaCategory; tags?: string[] } = {};
  if (b.alt !== undefined) {
    if (typeof b.alt !== "string" || b.alt.length > MAX_ALT) return Response.json({ error: "Alt text is too long." }, { status: 400 });
    patch.alt = b.alt;
  }
  if (b.category !== undefined) {
    if (!isMediaCategory(b.category)) return Response.json({ error: "Unknown category." }, { status: 400 });
    patch.category = b.category;
  }
  if (b.tags !== undefined) {
    if (!Array.isArray(b.tags) || !b.tags.every((t) => typeof t === "string")) {
      return Response.json({ error: "Tags must be text." }, { status: 400 });
    }
    patch.tags = b.tags;
  }
  try {
    const supabase = getSupabaseClient();
    if (patch.alt !== undefined && patch.alt.trim() === "" && (await slotsUsingAssets(supabase, [id])).length > 0) {
      return Response.json(
        { error: "This photo is on the site — keep alt text, or remove it from the site first." },
        { status: 400 },
      );
    }
    const asset = await updateLibraryAsset(supabase, id, patch);
    if (!asset) return Response.json({ error: "Not found." }, { status: 404 });
    for (const path of await pathsUsingAssets(supabase, [id])) revalidatePath(path);
    return Response.json({ asset });
  } catch (err) {
    return serverError("Library update failed", err);
  }
}

export async function DELETE(_request: Request, { params }: Params) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { id } = await params;
  if (!isUuid(id)) return Response.json({ error: "Not found." }, { status: 404 });
  try {
    const result = await deleteLibraryAsset(getSupabaseClient(), id);
    if (result.ok) return Response.json({ ok: true });
    if ("notFound" in result) return Response.json({ error: "Not found." }, { status: 404 });
    return Response.json(
      { error: `Still used on: ${result.usedIn.join(", ")}. Remove it there first.`, usedIn: result.usedIn },
      { status: 409 },
    );
  } catch (err) {
    return serverError("Library delete failed", err);
  }
}
