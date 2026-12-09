import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { findGallery, notFound, serverError } from "@/lib/galleryAdmin";
import { originalKey } from "@/lib/galleryStorage";
import { checkUpload } from "@/lib/galleryUploads";
import { createLibraryAsset } from "@/lib/mediaAssets";
import { isMediaCategory } from "@/lib/mediaLibrary";
import { readPrivateObject } from "@/lib/mediaStorage";
import { namesMatch } from "@/lib/names";
import { getReleaseStatus } from "@/lib/releaseStatus";

// Body: { filename, category, alt?, confirmName? }. One photo per call so a
// big selection never runs into the function time limit; the browser loops.
// The release check is re-done here — the panel's state is never trusted.
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { slug } = await params;
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const filename = typeof b.filename === "string" ? b.filename : "";
  const alt = typeof b.alt === "string" ? b.alt.slice(0, 400) : "";
  const confirmName = typeof b.confirmName === "string" ? b.confirmName : "";
  const category = b.category;
  // Size 1 is a placeholder: only the name and type are checked here; the
  // real size is validated by the upload step that produced this filename.
  const check = checkUpload(filename, 1);
  if (!check.ok || check.isVideo || !check.previewable || !isMediaCategory(category)) {
    return Response.json({ error: "Only photos can go on the site." }, { status: 400 });
  }
  const supabase = getSupabaseClient();
  try {
    const gallery = await findGallery(supabase, slug);
    if (!gallery) return notFound();

    const release = await getReleaseStatus(supabase, gallery.booking_id);
    let overrideName: string | null = null;
    if (release.kind !== "signed") {
      if (!namesMatch(confirmName, gallery.client_name)) {
        return Response.json({ error: "Type the client’s name to confirm you have permission." }, { status: 403 });
      }
      overrideName = confirmName.trim().replace(/\s+/g, " ");
    }

    const existing = await supabase
      .from("media_assets")
      .select("id")
      .eq("source_gallery_id", gallery.id)
      .eq("source_filename", filename)
      .maybeSingle();
    if (existing.error) throw existing.error;
    if (existing.data) return Response.json({ status: "exists", assetId: existing.data.id });

    const original = await readPrivateObject(originalKey(slug, filename));
    try {
      const asset = await createLibraryAsset(supabase, {
        original,
        category,
        alt,
        source: { galleryId: gallery.id, bookingId: gallery.booking_id, filename, clientName: gallery.client_name, overrideName },
      });
      return Response.json({ status: "added", asset });
    } catch (err) {
      if ((err as { code?: string }).code === "23505") {
        return Response.json({ status: "exists" });
      }
      throw err;
    }
  } catch (err) {
    return serverError("Promote to library failed", err);
  }
}
