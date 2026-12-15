import { runJob } from "@/lib/jobRuns";
import { sendDueInvoiceReminders } from "@/lib/invoiceReminders";

// Same CRON_SECRET bearer auth as /api/cron/send-session-reminders.
export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization");
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return new Response("Unauthorized.", { status: 401 });
  }

  try {
    const result = await runJob("invoice_reminders", () => sendDueInvoiceReminders());
    return Response.json(result);
  } catch (err) {
    console.error("Invoice reminder cron failed:", err);
    return Response.json({ error: "Failed." }, { status: 500 });
  }
}
