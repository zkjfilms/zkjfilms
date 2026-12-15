import { getSupabaseClient } from "@/lib/supabase";

export type JobName = "session_reminders" | "invoice_reminders" | "google_calendar_sync";

// How long without a successful run before admin shows a warning. Generous:
// GitHub's scheduler routinely runs these hours late.
export const JOB_MAX_QUIET_HOURS: Record<JobName, number> = {
  session_reminders: 26,
  invoice_reminders: 50,
  google_calendar_sync: 26,
};

export const JOB_LABELS: Record<JobName, string> = {
  session_reminders: "Session & gallery reminders",
  invoice_reminders: "Invoice reminders",
  google_calendar_sync: "Google Calendar sync",
};

async function upsert(job: JobName, fields: Record<string, unknown>) {
  try {
    const { error } = await getSupabaseClient().from("job_runs").upsert({ job, ...fields }, { onConflict: "job" });
    if (error) console.error(`job_runs update failed for ${job}:`, error);
  } catch (err) {
    console.error(`job_runs update failed for ${job}:`, err);
  }
}

// Wraps a scheduled job so admin can see when it last ran and whether it failed.
export async function runJob<T>(job: JobName, fn: () => Promise<T>): Promise<T> {
  await upsert(job, { last_started_at: new Date().toISOString() });
  try {
    const result = await fn();
    await upsert(job, { last_success_at: new Date().toISOString(), last_result: result ?? null });
    return result;
  } catch (err) {
    await upsert(job, {
      last_error: (err instanceof Error ? err.message : String(err)).slice(0, 500),
      last_error_at: new Date().toISOString(),
    });
    throw err;
  }
}

export type JobRunRow = {
  job: string;
  last_started_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
  last_error_at: string | null;
};

// Warnings for "Needs attention". A job with no row yet hasn't run since
// this tracking shipped, so it isn't flagged.
export function jobWarnings(rows: JobRunRow[], now: Date = new Date()): { job: JobName; message: string }[] {
  const out: { job: JobName; message: string }[] = [];
  for (const job of Object.keys(JOB_MAX_QUIET_HOURS) as JobName[]) {
    const row = rows.find((r) => r.job === job);
    if (!row) continue;
    const lastOk = row.last_success_at ? Date.parse(row.last_success_at) : null;
    const lastErr = row.last_error_at ? Date.parse(row.last_error_at) : null;
    if (lastErr !== null && (lastOk === null || lastErr > lastOk)) {
      out.push({ job, message: `${JOB_LABELS[job]} failed on its last run: ${row.last_error ?? "unknown error"}` });
      continue;
    }
    const quietMs = JOB_MAX_QUIET_HOURS[job] * 60 * 60 * 1000;
    const since = lastOk ?? (row.last_started_at ? Date.parse(row.last_started_at) : null);
    if (since !== null && now.getTime() - since > quietMs) {
      const hours = Math.round((now.getTime() - since) / (60 * 60 * 1000));
      out.push({ job, message: `${JOB_LABELS[job]} hasn't run successfully in ${hours} hours` });
    }
  }
  return out;
}
