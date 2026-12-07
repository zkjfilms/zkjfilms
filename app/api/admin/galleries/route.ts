import bcrypt from "bcryptjs";
import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { generateGalleryPassword, generateGalleryPin } from "@/lib/galleryCredentials";
import { SLUG_PATTERN } from "@/lib/galleryUploads";
import { isIsoDate } from "@/lib/schedules";
import { EMAIL_REGEX, businessLocalToUtcIso } from "@/lib/scheduling";
import { capitalizeName } from "@/lib/names";
import { serverError } from "@/lib/galleryAdmin";
import { hasStoredFiles } from "@/lib/galleryStorage";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Body: { slug, title, clientName, clientEmail?, bookingId?, expiresOn? }
// Returns the password and PIN once — only their hashes are stored.
export async function POST(request: Request) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const slug = typeof b.slug === "string" ? b.slug.trim() : "";
  const title = typeof b.title === "string" ? b.title.trim() : "";
  const clientName = typeof b.clientName === "string" ? capitalizeName(b.clientName) : "";
  const clientEmail = typeof b.clientEmail === "string" ? b.clientEmail.trim() : "";
  const bookingId = typeof b.bookingId === "string" && b.bookingId ? b.bookingId : null;
  const expiresOn = typeof b.expiresOn === "string" && b.expiresOn ? b.expiresOn : null;

  if (!SLUG_PATTERN.test(slug) || slug.length > 60) {
    return Response.json(
      { error: "Web address: lowercase letters, numbers and single hyphens only." },
      { status: 400 },
    );
  }
  if (!title || title.length > 120) return Response.json({ error: "Add a title." }, { status: 400 });
  if (!clientName || clientName.length > 200) {
    return Response.json({ error: "Add the client's name." }, { status: 400 });
  }
  if (clientEmail && (clientEmail.length > 254 || !EMAIL_REGEX.test(clientEmail))) {
    return Response.json({ error: "That email doesn't look right." }, { status: 400 });
  }
  if (bookingId !== null && !UUID_RE.test(bookingId)) {
    return Response.json({ error: "Invalid booking." }, { status: 400 });
  }
  if (expiresOn !== null && !isIsoDate(expiresOn)) {
    return Response.json({ error: "Invalid expiry date." }, { status: 400 });
  }

  try {
    const supabase = getSupabaseClient();
    const { data: existing, error: lookupError } = await supabase
      .from("galleries")
      .select("slug")
      .eq("slug", slug)
      .maybeSingle();
    if (lookupError) throw lookupError;
    if (existing) {
      return Response.json({ error: `A gallery at /gallery/${slug} already exists.` }, { status: 409 });
    }
    if (await hasStoredFiles(slug)) {
      return Response.json(
        {
          error: `Photos from an earlier gallery are still stored at /gallery/${slug}. Pick a different web address.`,
        },
        { status: 409 },
      );
    }

    const password = generateGalleryPassword();
    const pin = generateGalleryPin();
    const [passwordHash, pinHash] = await Promise.all([bcrypt.hash(password, 10), bcrypt.hash(pin, 10)]);
    const { error } = await supabase.from("galleries").insert({
      slug,
      title,
      client_name: clientName,
      client_email: clientEmail || null,
      booking_id: bookingId,
      password_hash: passwordHash,
      pin_hash: pinHash,
      // Open through the end of the chosen day, studio time.
      expires_at: expiresOn ? businessLocalToUtcIso(expiresOn, "23:59") : null,
    });
    if (error) {
      if (error.code === "23503") {
        return Response.json({ error: "That booking no longer exists." }, { status: 400 });
      }
      if (error.code === "23505") {
        return Response.json({ error: `A gallery at /gallery/${slug} already exists.` }, { status: 409 });
      }
      throw error;
    }
    return Response.json({ ok: true, slug, password, pin });
  } catch (err) {
    return serverError("Gallery create failed", err);
  }
}
