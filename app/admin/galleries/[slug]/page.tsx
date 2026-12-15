import type { Metadata } from "next";
import { getSupabaseClient } from "@/lib/supabase";
import Link from "next/link";
import { listGallery, type GalleryMedia, type GalleryZip } from "@/lib/r2";
import NotifyClientPanel from "./NotifyClientPanel";
import GallerySettings from "./GallerySettings";
import GalleryUploader from "./GalleryUploader";
import GalleryPhotos, { type AdminPhoto } from "./GalleryPhotos";
import { fetchBookingOptions, type BookingOption } from "@/lib/galleryAdmin";
import { utcIsoToBusinessDate } from "@/lib/scheduling";
import { getConfirmedBookingClients } from "@/lib/clientDirectory";
import { requireAdmin } from "@/lib/adminAccess";
import { getReleaseStatus, type ReleaseStatus } from "@/lib/releaseStatus";
import { loadHistory } from "@/lib/admin/history";
import { formatBusinessDateTime } from "@/lib/format";
import { EXPIRY_REMINDER_DAYS } from "@/lib/galleryExpiryReminders";
import HistoryPanel from "../../HistoryPanel";
import ActionButton from "../../ActionButton";

// robots noindex is inherited from app/admin/layout.tsx.
export function generateMetadata(): Metadata {
  return { title: "Admin — Gallery" };
}

// Date.now() stays in a plain helper, not the component body (purity rule).
function nowMs(): number {
  return Date.now();
}

export default async function AdminGalleryDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  // The admin layout swaps in the login gate, but Next still renders this
  // page into the RSC payload — so every page must check access itself.
  if (!(await requireAdmin())) return null;
  const { slug } = await params;
  const supabase = getSupabaseClient();

  // Deliberately not gated by isGalleryUnavailable — unlike the
  // client-facing /gallery/[slug] route, the photographer should still
  // be able to pull favorites/downloads from an archived or expired
  // gallery for their own reference.
  const { data: gallery, error } = await supabase
    .from("galleries")
    .select(
      "id, title, client_name, client_email, credentials_sent_at, booking_id, expires_at, archived_at, expiry_reminder_sent_at, first_viewed_at, last_viewed_at, view_count",
    )
    .eq("slug", slug)
    .maybeSingle();

  if (error) {
    console.error("Supabase gallery lookup failed:", error);
  }

  if (!gallery) {
    return (
      <div className="mx-auto w-full max-w-5xl px-6 py-16 sm:px-10">
        <p className="text-muted">Gallery not found.</p>
      </div>
    );
  }

  const { data: favoriteRows, error: favoritesError } = await supabase
    .from("gallery_favorites")
    .select("image_key")
    .eq("gallery_id", gallery.id);

  if (favoritesError) {
    console.error("Failed to load gallery favorites:", favoritesError);
  }
  const favoritedKeys = new Set((favoriteRows ?? []).map((row) => row.image_key));

  let images: GalleryMedia[];
  let fullZip: GalleryZip | null = null;
  let imagesError = false;
  try {
    ({ images, fullZip } = await listGallery(slug));
  } catch (err) {
    console.error("Failed to list gallery images from R2:", err);
    images = [];
    imagesError = true;
  }

  // Notifying needs an email — leave out clients booked without one.
  const directory = (await getConfirmedBookingClients(supabase)).filter((c) => c.email);

  let bookings: BookingOption[] = [];
  try {
    bookings = await fetchBookingOptions(supabase, gallery.booking_id);
  } catch (err) {
    console.error("Failed to load bookings for gallery link:", err);
  }

  const photos: AdminPhoto[] = images.map((m) => ({
    key: m.key,
    filename: m.filename,
    thumbUrl: m.thumbUrl,
    previewUrl: m.previewUrl,
    isVideo: m.isVideo,
    size: m.size,
    favorited: favoritedKeys.has(m.key),
  }));

  let release: ReleaseStatus | null = null;
  try {
    release = await getReleaseStatus(supabase, gallery.booking_id);
  } catch (err) {
    console.error("Release status check failed:", err);
  }
  const { data: promotedRows, error: promotedError } = await supabase
    .from("media_assets")
    .select("source_filename")
    .eq("source_gallery_id", gallery.id);
  if (promotedError) console.error("Promoted photo lookup failed:", promotedError);
  const promotedFilenames = (promotedRows ?? []).map((r) => r.source_filename as string);

  const history = await loadHistory({ galleryId: gallery.id });
  const viewsLine = gallery.first_viewed_at
    ? `Opened ${gallery.view_count} time${gallery.view_count === 1 ? "" : "s"} · first ${formatBusinessDateTime(
        gallery.first_viewed_at,
      )} · last ${formatBusinessDateTime(gallery.last_viewed_at ?? gallery.first_viewed_at)}`
    : gallery.credentials_sent_at
      ? "Not opened yet"
      : "Not sent to the client yet";
  const expiresMs = gallery.expires_at ? new Date(gallery.expires_at).getTime() : null;
  const expiryLine =
    expiresMs === null
      ? null
      : expiresMs <= nowMs()
        ? "Expired"
        : gallery.expiry_reminder_sent_at
          ? `Expiry reminder sent ${formatBusinessDateTime(gallery.expiry_reminder_sent_at)}`
          : !gallery.client_email
            ? "No expiry reminder — no client email"
            : `Expiry reminder goes out about ${formatBusinessDateTime(
                new Date(expiresMs - EXPIRY_REMINDER_DAYS * 24 * 60 * 60 * 1000).toISOString(),
              )}`;

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-16 sm:px-10">
      <div className="mb-10 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-serif text-3xl italic text-foreground sm:text-4xl">
            {gallery.title}
          </h1>
          <p className="mt-1 text-sm text-muted">
            {gallery.client_name} · /gallery/{slug}
          </p>
          <p className="mt-1 text-xs text-muted">{viewsLine}</p>
          {expiryLine && (
            <p className="mt-1 flex flex-wrap items-center gap-3 text-xs text-muted">
              {expiryLine}
              {gallery.client_email && expiresMs !== null && expiresMs > nowMs() && !gallery.archived_at && (
                <ActionButton
                  endpoint={`/api/admin/galleries/${slug}/remind-expiry`}
                  label={gallery.expiry_reminder_sent_at ? "Send again now" : "Send now"}
                  confirmText={`Email the expiry reminder to ${gallery.client_email}?`}
                />
              )}
            </p>
          )}
        </div>
        <Link
          href={`/gallery/${slug}`}
          target="_blank"
          className="text-xs uppercase tracking-[0.2em] text-accent underline-offset-4 hover:underline"
        >
          Open client view &#8599;
        </Link>
      </div>

      <div className="space-y-10">
        <GalleryUploader slug={slug} />

        {imagesError ? (
          <p className="text-muted">Photos couldn&rsquo;t be loaded from storage right now.</p>
        ) : (
          <GalleryPhotos
            slug={slug}
            photos={photos}
            hasZip={fullZip !== null}
            galleryTitle={gallery.title}
            clientName={gallery.client_name}
            release={release}
            promotedFilenames={promotedFilenames}
          />
        )}

        <GallerySettings
          slug={slug}
          bookings={bookings}
          initial={{
            title: gallery.title,
            clientName: gallery.client_name,
            clientEmail: gallery.client_email ?? "",
            bookingId: gallery.booking_id ?? "",
            expiresOn: gallery.expires_at ? utcIsoToBusinessDate(gallery.expires_at) : "",
            archived: gallery.archived_at !== null,
          }}
        />

        <NotifyClientPanel
          slug={slug}
          initialClientEmail={gallery.client_email}
          initialSentAt={gallery.credentials_sent_at}
          directory={directory}
        />
      </div>

      <HistoryPanel items={history} />
    </div>
  );
}
