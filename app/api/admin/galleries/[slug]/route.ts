import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { findGallery, notFound, serverError } from "@/lib/galleryAdmin";
import { deleteAllGalleryFiles } from "@/lib/galleryStorage";
import { isIsoDate } from "@/lib/schedules";
import { EMAIL_REGEX, businessLocalToUtcIso } from "@/lib/scheduling";
import { capitalizeName } from "@/lib/names";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Params = { params: Promise<{ slug: string }> };

// Body: any of { title, clientName, clientEmail (""/null clears),
// bookingId (null clears), expiresOn ("YYYY-MM-DD" | null = never),
// archived (boolean) }.
export async function PATCH(request: Request, { params }: Params) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { slug } = await params;
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const update: Record<string, unknown> = {};

  if ("title" in b) {
    const title = typeof b.title === "string" ? b.title.trim() : "";
    if (!title || title.length > 120) return Response.json({ error: "Add a title." }, { status: 400 });
    update.title = title;
  }
  if ("clientName" in b) {
    const name = typeof b.clientName === "string" ? capitalizeName(b.clientName) : "";
    if (!name || name.length > 200) return Response.json({ error: "Add the client's name." }, { status: 400 });
    update.client_name = name;
  }
  if ("clientEmail" in b) {
    const email = typeof b.clientEmail === "string" ? b.clientEmail.trim() : "";
    if (email && (email.length > 254 || !EMAIL_REGEX.test(email))) {
      return Response.json({ error: "That email doesn't look right." }, { status: 400 });
    }
    update.client_email = email || null;
  }
  if ("bookingId" in b) {
    if (b.bookingId !== null && (typeof b.bookingId !== "string" || !UUID_RE.test(b.bookingId))) {
      return Response.json({ error: "Invalid booking." }, { status: 400 });
    }
    update.booking_id = b.bookingId;
  }
  if ("expiresOn" in b) {
    if (b.expiresOn !== null && !isIsoDate(b.expiresOn)) {
      return Response.json({ error: "Invalid expiry date." }, { status: 400 });
    }
    update.expires_at = b.expiresOn === null ? null : businessLocalToUtcIso(b.expiresOn as string, "23:59");
    // A new expiry date earns a new heads-up email (lib/galleryExpiryReminders.ts).
    update.expiry_reminder_sent_at = null;
  }
  if ("archived" in b) {
    if (typeof b.archived !== "boolean") return Response.json({ error: "Invalid request." }, { status: 400 });
    // Archiving keeps expires_at, so unarchiving restores the old expiry.
    update.archived_at = b.archived ? new Date().toISOString() : null;
  }
  if (Object.keys(update).length === 0) {
    return Response.json({ error: "Nothing to change." }, { status: 400 });
  }

  try {
    const supabase = getSupabaseClient();
    const gallery = await findGallery(supabase, slug);
    if (!gallery) return notFound();
    const { error } = await supabase.from("galleries").update(update).eq("id", gallery.id);
    if (error?.code === "23503") {
      return Response.json({ error: "That booking no longer exists." }, { status: 400 });
    }
    if (error) throw error;
    return Response.json({ ok: true });
  } catch (err) {
    return serverError("Gallery update failed", err);
  }
}

// Body: { confirm: "<slug>" }. Permanently deletes the gallery and every
// stored photo, preview and zip.
export async function DELETE(request: Request, { params }: Params) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { slug } = await params;
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  if (b.confirm !== slug) {
    return Response.json({ error: "Type the gallery's web address to confirm." }, { status: 400 });
  }
  try {
    const supabase = getSupabaseClient();
    const gallery = await findGallery(supabase, slug);
    if (!gallery) return notFound();
    // Files first: if storage fails the gallery row stays, so it can be retried.
    const removed = await deleteAllGalleryFiles(slug);
    const { error } = await supabase.from("galleries").delete().eq("id", gallery.id);
    if (error) throw error;
    return Response.json({ ok: true, removed });
  } catch (err) {
    return serverError("Gallery delete failed", err);
  }
}
