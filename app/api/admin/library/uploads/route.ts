import { requireAdmin } from "@/lib/adminAccess";
import { serverError } from "@/lib/galleryAdmin";
import { checkLibraryUpload } from "@/lib/mediaLibrary";
import { createIncomingUploadUrl, newIncomingKey } from "@/lib/mediaStorage";

// Body: { filename, size }. Returns a signed PUT URL into the private
// library-incoming/ holding area.
export async function POST(request: Request) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const filename = typeof b.filename === "string" ? b.filename : "";
  const size = typeof b.size === "number" ? b.size : Number.NaN;
  const check = checkLibraryUpload(filename, size);
  if (!check.ok) return Response.json({ error: check.reason }, { status: 400 });
  try {
    const key = newIncomingKey(filename);
    const url = await createIncomingUploadUrl(key, check.contentType);
    return Response.json({ url, key, contentType: check.contentType });
  } catch (err) {
    return serverError("Library upload target failed", err);
  }
}
