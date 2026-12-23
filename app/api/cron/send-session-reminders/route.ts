import { runJob } from "@/lib/jobRuns";
import { sendDueSessionReminders } from "@/lib/sessionReminders";
import { sendDueGalleryExpiryReminders } from "@/lib/galleryExpiryReminders";
import { sendDuePartnerReminders, sendDueReleaseAlerts } from "@/lib/releaseReminders";

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization");
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return new Response("Unauthorized.", { status: 401 });
  }

  try {
    const { result, galleries, partners, releaseAlerts } = await runJob("session_reminders", async () => {
      const result = await sendDueSessionReminders();
      // Gallery expiry reminders ride along on this job (same cadence, same
      // claim-then-send pattern); a failure there must not mask the above.
      let galleries: { sent: number; failed: number } | { error: string };
      try {
        galleries = await sendDueGalleryExpiryReminders();
      } catch (err) {
        console.error("Gallery expiry reminders failed:", err);
        galleries = { error: "Failed." };
      }
      // Couples sessions: partner signing reminders, and the owner's alert for
      // sessions within 24 hours with unsigned releases. Same isolation.
      let partners: { sent: number; failed: number } | { error: string };
      try {
        partners = await sendDuePartnerReminders();
      } catch (err) {
        console.error("Partner signing reminders failed:", err);
        partners = { error: "Failed." };
      }
      let releaseAlerts: { alerted: number } | { error: string };
      try {
        releaseAlerts = await sendDueReleaseAlerts();
      } catch (err) {
        console.error("Release alerts failed:", err);
        releaseAlerts = { error: "Failed." };
      }
      return { result, galleries, partners, releaseAlerts };
    });
    return Response.json({ ...result, galleries, partners, releaseAlerts });
  } catch (err) {
    console.error("Session reminder cron failed:", err);
    return Response.json({ error: "Failed." }, { status: 500 });
  }
}
