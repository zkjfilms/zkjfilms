import { runJob } from "@/lib/jobRuns";
import { sendDueSessionReminders } from "@/lib/sessionReminders";
import { sendDueGalleryExpiryReminders } from "@/lib/galleryExpiryReminders";

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization");
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return new Response("Unauthorized.", { status: 401 });
  }

  try {
    const { result, galleries } = await runJob("session_reminders", async () => {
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
      return { result, galleries };
    });
    return Response.json({ ...result, galleries });
  } catch (err) {
    console.error("Session reminder cron failed:", err);
    return Response.json({ error: "Failed." }, { status: 500 });
  }
}
