import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { findGallery, notFound, serverError } from "@/lib/galleryAdmin";
import { buildGalleryZip, getZipStatus } from "@/lib/galleryStorage";

// Streaming every original through one function: give it the full
// allowance. Very large (video) galleries can still run out of time —
// "Download all" then zips in the client's browser instead.
export const maxDuration = 300;

type Params = { params: Promise<{ slug: string }> };

export async function GET(_request: Request, { params }: Params) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { slug } = await params;
  try {
    if (!(await findGallery(getSupabaseClient(), slug))) return notFound();
    return Response.json(await getZipStatus(slug));
  } catch (err) {
    return serverError("Gallery zip status failed", err);
  }
}

export async function POST(_request: Request, { params }: Params) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { slug } = await params;
  try {
    if (!(await findGallery(getSupabaseClient(), slug))) return notFound();
    return Response.json({ result: await buildGalleryZip(slug) });
  } catch (err) {
    return serverError("Gallery zip build failed", err);
  }
}
