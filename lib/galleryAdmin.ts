import type { SupabaseClient } from "@supabase/supabase-js";
import { SLUG_PATTERN } from "@/lib/galleryUploads";

export type GalleryRow = {
  id: string;
  slug: string;
  title: string;
  client_name: string;
  client_email: string | null;
  booking_id: string | null;
  expires_at: string | null;
  archived_at: string | null;
};

export const GALLERY_COLUMNS =
  "id, slug, title, client_name, client_email, booking_id, expires_at, archived_at";

// Looks up a gallery by slug for the admin API. Returns null for an
// invalid slug or a missing gallery; throws on a database error.
export async function findGallery(
  supabase: SupabaseClient,
  slug: string,
): Promise<GalleryRow | null> {
  if (!SLUG_PATTERN.test(slug)) return null;
  const { data, error } = await supabase
    .from("galleries")
    .select(GALLERY_COLUMNS)
    .eq("slug", slug)
    .maybeSingle();
  if (error) throw error;
  return (data as GalleryRow | null) ?? null;
}

export function notFound(): Response {
  return Response.json({ error: "Gallery not found." }, { status: 404 });
}

export function serverError(context: string, err: unknown): Response {
  console.error(`${context}:`, err);
  return Response.json({ error: "Something went wrong. Please try again." }, { status: 500 });
}

export type BookingOption = {
  id: string;
  label: string;
  clientName: string;
  clientEmail: string | null;
  typeName: string | null;
};

// Recent and upcoming confirmed bookings to link a gallery to.
export async function fetchBookingOptions(supabase: SupabaseClient): Promise<BookingOption[]> {
  const since = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from("bookings")
    .select("id, client_name, client_email, start_time, appointment_types(name)")
    .eq("status", "confirmed")
    .gte("start_time", since)
    .order("start_time", { ascending: false })
    .limit(300);
  if (error) throw error;
  return (data ?? []).map((b) => {
    const type = Array.isArray(b.appointment_types) ? b.appointment_types[0] : b.appointment_types;
    const typeName = (type as { name?: string } | null)?.name ?? null;
    const date = new Date(b.start_time).toLocaleDateString("en-US", {
      timeZone: "America/Chicago",
      month: "short",
      day: "numeric",
      year: "numeric",
    });
    return {
      id: b.id,
      label: `${date} · ${b.client_name}${typeName ? ` · ${typeName}` : ""}`,
      clientName: b.client_name,
      clientEmail: b.client_email ?? null,
      typeName,
    };
  });
}
