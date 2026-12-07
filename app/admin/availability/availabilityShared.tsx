"use client";

import { useState } from "react";
import type { AvailabilitySchedule } from "@/lib/schedules";
import { formatHoursRange } from "@/lib/schedules";

export type Preset = { id: string; name: string; startTime: string; endTime: string };
export type DayChange = {
  date: string;
  isClosed: boolean;
  startTime: string | null;
  endTime: string | null;
};
export type HoursConfig = {
  schedules: AvailabilitySchedule[];
  presets: Preset[];
  hoursDisplayText: string;
  generatedHoursText: string;
  today: string;
};
export type Hours = { startTime: string; endTime: string };

export const BUTTON_PRIMARY =
  "border border-foreground px-5 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background disabled:opacity-50";
export const BUTTON_TEXT =
  "text-xs uppercase tracking-[0.15em] text-muted underline underline-offset-4 transition-colors hover:text-foreground disabled:opacity-50";
export const INPUT =
  "border-b border-border bg-transparent py-1 text-sm text-foreground outline-none focus:border-accent";
export const LABEL = "text-xs uppercase tracking-[0.15em] text-muted";

// Dates are business-local "YYYY-MM-DD"; format them as UTC so the
// viewer's own timezone never shifts the day.
export function formatDay(date: string, opts: Intl.DateTimeFormatOptions): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { ...opts, timeZone: "UTC" });
}

export function formatSpan(start: string, end: string): string {
  const opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" };
  return start === end ? formatDay(start, opts) : `${formatDay(start, opts)} – ${formatDay(end, opts)}`;
}

export function hoursLabel(hours: Hours | null): string {
  return hours ? formatHoursRange(hours.startTime, hours.endTime) : "Closed";
}

export function toInput(time: string): string {
  return time.slice(0, 5);
}

export async function postJson(
  url: string,
  body: unknown,
  method: "POST" | "PUT" | "PATCH" | "DELETE" = "POST",
): Promise<string | null> {
  try {
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.ok) return null;
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    return data.error ?? "Something went wrong. Please try again.";
  } catch {
    return "Couldn't reach the server. Check your connection and try again.";
  }
}

// Saved hours dropdown with a "Custom" option that reveals time inputs.
export function HoursPicker({
  presets,
  value,
  onChange,
  idPrefix,
}: {
  presets: Preset[];
  value: Hours;
  onChange: (hours: Hours) => void;
  idPrefix: string;
}) {
  const match = presets.find(
    (p) => toInput(p.startTime) === toInput(value.startTime) && toInput(p.endTime) === toInput(value.endTime),
  );
  const [customMode, setCustomMode] = useState(!match);
  const selected = customMode || !match ? "custom" : match.id;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <select
        aria-label="Hours"
        value={selected}
        onChange={(e) => {
          const preset = presets.find((p) => p.id === e.target.value);
          setCustomMode(!preset);
          if (preset) onChange({ startTime: toInput(preset.startTime), endTime: toInput(preset.endTime) });
        }}
        className={`${INPUT} pr-2`}
      >
        {presets.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} ({formatHoursRange(p.startTime, p.endTime)})
          </option>
        ))}
        <option value="custom">Custom hours</option>
      </select>
      {selected === "custom" && (
        <span className="flex items-center gap-2">
          <input
            id={`${idPrefix}-start`}
            type="time"
            aria-label="Start time"
            value={toInput(value.startTime)}
            onChange={(e) => onChange({ ...value, startTime: e.target.value })}
            className={INPUT}
          />
          <span className="text-muted">to</span>
          <input
            id={`${idPrefix}-end`}
            type="time"
            aria-label="End time"
            value={toInput(value.endTime)}
            onChange={(e) => onChange({ ...value, endTime: e.target.value })}
            className={INPUT}
          />
        </span>
      )}
    </div>
  );
}
