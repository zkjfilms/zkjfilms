"use client";

import { useState } from "react";
import {
  BUTTON_TEXT,
  LABEL,
  formatDay,
  hoursLabel,
  postJson,
  type DayChange,
} from "./availabilityShared";

// Every upcoming day that's been changed from the schedules, so one-off
// changes (and leftovers from the old weekly hours) are easy to find and
// undo.
export default function DayChangesList({
  dayChanges,
  onChanged,
}: {
  dayChanges: DayChange[];
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const [error, setError] = useState("");

  async function reset(key: string, dates: string[]) {
    setBusy(key);
    setError("");
    const err = await postJson("/api/admin/availability-overrides", { dates, action: "reset" });
    setBusy(null);
    setConfirmAll(false);
    if (err) setError(err);
    else onChanged();
  }

  if (dayChanges.length === 0) {
    return <p className="text-sm text-muted">No upcoming day changes &mdash; your schedules apply.</p>;
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className={LABEL}>
          Upcoming day changes ({dayChanges.length})
        </p>
        {confirmAll ? (
          <span className="flex items-center gap-3 text-xs text-foreground">
            Reset all {dayChanges.length} to your schedules?
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => reset("all", dayChanges.map((c) => c.date))}
              className="text-xs uppercase tracking-[0.15em] text-red-700 underline underline-offset-4"
            >
              Reset all
            </button>
            <button type="button" onClick={() => setConfirmAll(false)} className={BUTTON_TEXT}>
              Cancel
            </button>
          </span>
        ) : (
          <button type="button" onClick={() => setConfirmAll(true)} className={BUTTON_TEXT}>
            Reset all
          </button>
        )}
      </div>
      <ul className="mt-3 divide-y divide-border border-y border-border">
        {dayChanges.map((c) => (
          <li key={c.date} className="flex items-center justify-between gap-3 py-2 text-sm">
            <span className="text-foreground">
              {formatDay(c.date, { weekday: "short", month: "short", day: "numeric", year: "numeric" })}
              <span className="ml-3 text-muted">
                {c.isClosed || !c.startTime || !c.endTime
                  ? "Closed"
                  : `Open ${hoursLabel({ startTime: c.startTime, endTime: c.endTime })}`}
              </span>
            </span>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => reset(c.date, [c.date])}
              className={BUTTON_TEXT}
            >
              {busy === c.date ? "Resetting…" : "Reset"}
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
