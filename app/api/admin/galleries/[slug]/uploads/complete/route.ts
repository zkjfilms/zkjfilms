import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { findGallery, notFound, serverError } from "@/lib/galleryAdmin";
import { abortMultipartUpload, completeMultipartUpload } from "@/lib/galleryStorage";
import { checkUpload } from "@/lib/galleryUploads";

// Body: { filename, uploadId, parts: [{ partNumber, etag }] } to finish a
// large-file upload, or { filename, uploadId, abort: true } to cancel it.
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { slug } = await params;
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const filename = typeof b.filename === "string" ? b.filename : "";
  const uploadId = typeof b.uploadId === "string" ? b.uploadId : "";
  if (!checkUpload(filename, 1).ok || !uploadId || uploadId.length > 1024) {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
  const parts = Array.isArray(b.parts) ? b.parts : [];
  const validParts = parts.every(
    (p) =>
      typeof p === "object" &&
      p !== null &&
      Number.isInteger((p as Record<string, unknown>).partNumber) &&
      typeof (p as Record<string, unknown>).etag === "string",
  );
  if (b.abort !== true && (parts.length === 0 || parts.length > 10000 || !validParts)) {
    return Response.json({ error: "Invalid upload parts." }, { status: 400 });
  }
  try {
    if (!(await findGallery(getSupabaseClient(), slug))) return notFound();
    if (b.abort === true) {
      await abortMultipartUpload(slug, filename, uploadId);
    } else {
      await completeMultipartUpload(
        slug,
        filename,
        uploadId,
        parts as { partNumber: number; etag: string }[],
      );
    }
    return Response.json({ ok: true });
  } catch (err) {
    return serverError("Gallery multipart finish failed", err);
  }
}
