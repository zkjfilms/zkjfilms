import { getSupabaseClient } from "@/lib/supabase";
import { emailKindLabel } from "@/lib/emailLog";
import { jobWarnings, type JobRunRow } from "@/lib/jobRuns";

export type FailedEmail = {
  id: string;
  created_at: string;
  kind: string;
  label: string;
  to_email: string | null;
  error: string | null;
  href: string | null;
};

type EmailRow = {
  id: string;
  created_at: string;
  kind: string;
  to_email: string | null;
  error: string | null;
  status: "sent" | "failed";
  booking_id: string | null;
  gallery_id: string | null;
  invoice_id: string | null;
  contract_id: string | null;
};

const refKey = (r: EmailRow) => `${r.kind}|${r.booking_id}|${r.gallery_id}|${r.invoice_id}|${r.contract_id}|${r.to_email}`;

// Failed sends not yet dismissed and not followed by a successful send of
// the same email (a retry, or the next cron run).
export function unresolvedFailures(rows: EmailRow[]): EmailRow[] {
  const lastSent = new Map<string, string>();
  for (const r of rows) {
    if (r.status !== "sent") continue;
    const k = refKey(r);
    if (!lastSent.has(k) || lastSent.get(k)! < r.created_at) lastSent.set(k, r.created_at);
  }
  return rows.filter((r) => r.status === "failed" && !((lastSent.get(refKey(r)) ?? "") > r.created_at));
}

export async function loadAttention(): Promise<{
  failedEmails: FailedEmail[];
  jobIssues: string[];
  failedRefunds: { id: string; client_name: string; canceled_at: string | null }[];
}> {
  const supabase = getSupabaseClient();
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const [emailsRes, jobsRes, googleRes, refundsRes] = await Promise.all([
    supabase
      .from("email_log")
      .select("id, created_at, kind, to_email, error, status, booking_id, gallery_id, invoice_id, contract_id")
      .gte("created_at", since)
      .is("acknowledged_at", null)
      .order("created_at", { ascending: false })
      .limit(500),
    supabase.from("job_runs").select("job, last_started_at, last_success_at, last_error, last_error_at"),
    supabase.from("google_calendar_sync").select("connected, last_synced_at, last_error, last_error_at").maybeSingle(),
    supabase
      .from("bookings")
      .select("id, client_name, canceled_at")
      .eq("refund_status", "failed")
      .gte("canceled_at", new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString())
      .order("canceled_at", { ascending: false })
      .limit(10),
  ]);
  if (emailsRes.error) console.error("Attention: email log failed:", emailsRes.error);
  if (jobsRes.error) console.error("Attention: job runs failed:", jobsRes.error);
  if (refundsRes.error) console.error("Attention: failed refunds query failed:", refundsRes.error);

  const failedEmails = unresolvedFailures((emailsRes.data ?? []) as EmailRow[])
    .slice(0, 10)
    .map((r) => ({
      id: r.id,
      created_at: r.created_at,
      kind: r.kind,
      label: emailKindLabel(r.kind),
      to_email: r.to_email,
      error: r.error,
      href: r.booking_id
        ? `/admin/bookings/${r.booking_id}`
        : r.invoice_id
          ? "/admin/invoices"
          : r.contract_id
            ? "/admin/contracts"
            : null,
    }));

  const jobIssues = jobWarnings((jobsRes.data ?? []) as JobRunRow[]).map((w) => w.message);
  const g = googleRes.data;
  if (g && !g.connected) jobIssues.unshift("Google Calendar isn't connected — busy times aren't blocking bookings.");
  else if (g?.last_error_at && (!g.last_synced_at || g.last_error_at > g.last_synced_at)) {
    jobIssues.unshift(`Google Calendar sync is failing: ${g.last_error ?? "unknown error"}. Reconnect it under Availability.`);
  }

  return { failedEmails, jobIssues, failedRefunds: refundsRes.data ?? [] };
}
