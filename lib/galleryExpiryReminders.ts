import { getSupabaseClient } from "@/lib/supabase";
import { sendGalleryExpiringEmail } from "@/lib/email";
import { SITE_URL } from "@/lib/seo";
import { withEmailRefs } from "@/lib/emailLog";

const DAY_MS = 24 * 60 * 60 * 1000;
// Remind this far ahead of expiry…
export const EXPIRY_REMINDER_DAYS = 7;
// …but not right on the heels of the gallery-ready email (a gallery
// delivered with a short expiry shouldn't get two emails back to back).
const MIN_DAYS_AFTER_DELIVERY = 2;

export type ExpiryReminderCandidate = {
  expires_at: string | null;
  archived_at: string | null;
  client_email: string | null;
  credentials_sent_at: string | null;
  expiry_reminder_sent_at: string | null;
};

export function galleryNeedsExpiryReminder(g: ExpiryReminderCandidate, now: Date = new Date()): boolean {
  if (!g.expires_at || g.archived_at || !g.client_email || !g.credentials_sent_at) return false;
  if (g.expiry_reminder_sent_at) return false;
  const expires = Date.parse(g.expires_at);
  const t = now.getTime();
  if (expires <= t || expires - t > EXPIRY_REMINDER_DAYS * DAY_MS) return false;
  return t - Date.parse(g.credentials_sent_at) >= MIN_DAYS_AFTER_DELIVERY * DAY_MS;
}

// Called from the send-session-reminders cron. Claims each gallery by
// setting expiry_reminder_sent_at before sending (so overlapping runs can't
// double-send) and releases the claim if the email fails.
// With `galleryId` (admin "Send now"), sends that gallery's reminder right
// away, skipping the timing rules but not the basics (email, not expired).
export async function sendDueGalleryExpiryReminders(
  options: { galleryId?: string } = {},
): Promise<{ sent: number; failed: number }> {
  const supabase = getSupabaseClient();
  const now = new Date();
  let query = supabase
    .from("galleries")
    .select("id, slug, title, client_name, client_email, expires_at, archived_at, credentials_sent_at, expiry_reminder_sent_at")
    .is("archived_at", null)
    .not("client_email", "is", null)
    .gt("expires_at", now.toISOString());
  query = options.galleryId
    ? query.eq("id", options.galleryId)
    : query
        .is("expiry_reminder_sent_at", null)
        .lte("expires_at", new Date(now.getTime() + EXPIRY_REMINDER_DAYS * DAY_MS).toISOString());
  const { data, error } = await query;
  if (error) {
    console.error("Failed to query galleries for expiry reminders:", error);
    return { sent: 0, failed: 0 };
  }

  let sent = 0;
  let failed = 0;
  for (const g of data ?? []) {
    if (!options.galleryId && !galleryNeedsExpiryReminder(g, now)) continue;
    const previous = g.expiry_reminder_sent_at;
    let claim = supabase.from("galleries").update({ expiry_reminder_sent_at: now.toISOString() }).eq("id", g.id);
    claim = previous ? claim.eq("expiry_reminder_sent_at", previous) : claim.is("expiry_reminder_sent_at", null);
    const { data: claimed, error: claimError } = await claim.select("id").maybeSingle();
    if (claimError || !claimed) {
      if (claimError) console.error(`Expiry reminder claim failed for gallery ${g.id}:`, claimError);
      continue;
    }
    try {
      const result = await withEmailRefs({ galleryId: g.id }, () =>
      sendGalleryExpiringEmail({
        clientEmail: g.client_email!,
        clientName: g.client_name,
        galleryTitle: g.title,
        galleryUrl: `${SITE_URL}/gallery/${g.slug}`,
        expiresAt: g.expires_at!,
      }),
    );
      if (!result.ok) throw new Error(result.error);
      sent += 1;
    } catch (err) {
      failed += 1;
      console.error(`Expiry reminder failed for gallery ${g.id}:`, err);
      const { error: releaseError } = await supabase
        .from("galleries")
        .update({ expiry_reminder_sent_at: previous })
        .eq("id", g.id);
      if (releaseError) console.error(`Couldn't release expiry reminder claim for gallery ${g.id}:`, releaseError);
    }
  }
  return { sent, failed };
}
