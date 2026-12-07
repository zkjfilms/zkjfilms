import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { findGallery, notFound, serverError } from "@/lib/galleryAdmin";
import { generatePreviews } from "@/lib/galleryStorage";
import { checkUpload } from "@/lib/galleryUploads";

// A 200 MB original takes a while to resize twice.
export const maxDuration = 120;

// Body: { filename }. Makes the grid and lightbox WebP previews for an
// uploaded photo. If this fails the gallery still works — it just shows
// the full-size original for that photo.
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { slug } = await params;
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const filename = typeof b.filename === "string" ? b.filename : "";
  const check = checkUpload(filename, 1);
  if (!check.ok || !check.previewable) {
    return Response.json({ error: "No preview for this file type." }, { status: 400 });
  }
  try {
    if (!(await findGallery(getSupabaseClient(), slug))) return notFound();
    await generatePreviews(slug, filename);
    return Response.json({ ok: true });
  } catch (err) {
    return serverError("Gallery preview failed", err);
  }
}
