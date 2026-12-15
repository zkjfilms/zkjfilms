import { describe, expect, it } from "vitest";
import { jobWarnings } from "@/lib/jobRuns";

const now = new Date("2026-12-15T12:00:00Z");
const row = (job: string, ok: string | null, err: string | null = null) => ({
  job,
  last_started_at: ok ?? err,
  last_success_at: ok,
  last_error: err ? "boom" : null,
  last_error_at: err,
});

describe("jobWarnings", () => {
  it("is quiet for healthy or never-run jobs", () => {
    expect(jobWarnings([row("session_reminders", "2026-12-15T08:00:00Z")], now)).toEqual([]);
    expect(jobWarnings([], now)).toEqual([]);
  });
  it("flags a job that's been quiet too long", () => {
    const w = jobWarnings([row("session_reminders", "2026-12-13T12:00:00Z")], now);
    expect(w[0].message).toMatch(/hasn't run successfully in 48 hours/);
  });
  it("flags a failure newer than the last success", () => {
    const w = jobWarnings([row("invoice_reminders", "2026-12-14T12:00:00Z", "2026-12-15T11:00:00Z")], now);
    expect(w[0].message).toMatch(/failed on its last run: boom/);
  });
});
