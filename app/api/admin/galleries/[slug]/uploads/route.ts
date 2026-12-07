import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { findGallery, notFound, serverError } from "@/lib/galleryAdmin";
import { createUploadTarget, listOriginals } from "@/lib/galleryStorage";
import { checkUpload } from "@/lib/galleryUploads";

type Params = { params: Promise<{ slug: string }> };

// What's already uploaded (filename + size), so the uploader can skip
// files that finished in an earlier, interrupted batch.
export async function GET(_request: Request, { params }: Params) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { slug } = await params;
  try {
    if (!(await findGallery(getSupabaseClient(), slug))) return notFound();
    return Response.json({ files: await listOriginals(slug) });
  } catch (err) {
    return serverError("Gallery file list failed", err);
  }
}

// Body: { filename, size }. Returns where the browser should upload the
// file: one signed URL, or signed URLs for each part of a large file.
export async function POST(request: Request, { params }: Params) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { slug } = await params;
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const filename = typeof b.filename === "string" ? b.filename : "";
  const size = typeof b.size === "number" ? b.size : NaN;
  const check = checkUpload(filename, size);
  if (!check.ok) return Response.json({ error: check.reason }, { status: 400 });
  try {
    if (!(await findGallery(getSupabaseClient(), slug))) return notFound();
    const target = await createUploadTarget(slug, filename, check.contentType, size);
    return Response.json({ target, contentType: check.contentType, previewable: check.previewable });
  } catch (err) {
    return serverError("Gallery upload target failed", err);
  }
}
