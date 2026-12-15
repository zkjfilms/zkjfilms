import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { sendDueGalleryExpiryReminders } from "@/lib/galleryExpiryReminders";

// Admin "Send expiry reminder now" for one gallery.
export async function POST(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { slug } = await params;
  const { data: gallery } = await getSupabaseClient().from("galleries").select("id").eq("slug", slug).maybeSingle();
  if (!gallery) return Response.json({ error: "Gallery not found." }, { status: 404 });

  const result = await sendDueGalleryExpiryReminders({ galleryId: gallery.id });
  if (result.sent === 1) return Response.json({ ok: true });
  if (result.failed > 0) return Response.json({ error: "The reminder failed to send. Check the email history." }, { status: 502 });
  return Response.json(
    { error: "Nothing to send — the gallery needs a client email, an expiry date in the future, and not be archived." },
    { status: 409 },
  );
}
