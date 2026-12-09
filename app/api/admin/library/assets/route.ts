import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { serverError } from "@/lib/galleryAdmin";
import { createLibraryAsset } from "@/lib/mediaAssets";
import { isMediaCategory } from "@/lib/mediaLibrary";
import { deletePrivateObject, isIncomingKey, readPrivateObject } from "@/lib/mediaStorage";

// Body: { incomingKey, category }. Processes an uploaded original into the
// library, then deletes the original from the holding area.
export async function POST(request: Request) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const incomingKey = typeof b.incomingKey === "string" ? b.incomingKey : "";
  if (!isIncomingKey(incomingKey) || !isMediaCategory(b.category)) {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
  try {
    const original = await readPrivateObject(incomingKey);
    const asset = await createLibraryAsset(getSupabaseClient(), { original, category: b.category });
    await deletePrivateObject(incomingKey).catch((err) => console.error("Incoming cleanup failed:", incomingKey, err));
    return Response.json({ asset });
  } catch (err) {
    return serverError("Library processing failed", err);
  }
}
