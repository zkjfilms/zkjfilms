import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { findGallery, notFound, serverError } from "@/lib/galleryAdmin";
import { originalKey, removePhotos } from "@/lib/galleryStorage";
import { checkUpload } from "@/lib/galleryUploads";

// Body: { filenames: [...] } — permanently removes those photos (and the
// client's favorites of them).
export async function DELETE(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { slug } = await params;
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const filenames = Array.isArray(b.filenames) ? b.filenames : [];
  if (
    filenames.length === 0 ||
    filenames.length > 2000 ||
    !filenames.every((f) => typeof f === "string" && checkUpload(f, 1).ok)
  ) {
    return Response.json({ error: "Pick photos to remove." }, { status: 400 });
  }
  try {
    const supabase = getSupabaseClient();
    const gallery = await findGallery(supabase, slug);
    if (!gallery) return notFound();
    await removePhotos(slug, filenames as string[]);
    const keys = (filenames as string[]).map((f) => originalKey(slug, f));
    for (let i = 0; i < keys.length; i += 100) {
      const { error } = await supabase
        .from("gallery_favorites")
        .delete()
        .eq("gallery_id", gallery.id)
        .in("image_key", keys.slice(i, i + 100));
      if (error) console.error("gallery_favorites cleanup failed:", error);
    }
    return Response.json({ ok: true, removed: filenames.length });
  } catch (err) {
    return serverError("Gallery photo removal failed", err);
  }
}
