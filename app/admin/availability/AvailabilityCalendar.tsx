"use client";

import { useEffect, useState } from "react";
import { addDays } from "@/lib/schedules";
import {
  BUTTON_PRIMARY,
  BUTTON_TEXT,
  HoursPicker,
  LABEL,
  formatDay,
  hoursLabel,
  postJson,
  toInput,
  type Hours,
  type Preset,
} from "./availabilityShared";

type DayData = {
  date: string;
  hours: Hours | null;
  scheduleHours: Hours | null;
  hasOverride: boolean;
  blockedCount: number;
};

const WEEKDAYS = ["S", "M", "T", "W", "T", "F", "S"];

function monthKey(date: string): string {
  return date.slice(0, 7);
}

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

// Every date from a to b inclusive, in order.
function datesBetween(a: string, b: string): string[] {
  const [start, end] = a <= b ? [a, b] : [b, a];
  const out: string[] = [];
  for (let d = start; d <= end && out.length < 400; d = addDays(d, 1)) out.push(d);
  return out;
}

export default function AvailabilityCalendar({
  today,
  presets,
  refreshKey,
  onChanged,
  onFocusDate,
}: {
  today: string;
  presets: Preset[];
  refreshKey: number;
  onChanged: () => void;
  onFocusDate: (date: string) => void;
}) {
  const [month, setMonth] = useState(monthKey(today));
  const [days, setDays] = useState<DayData[]>([]);
  const visibleDays = days.filter((d) => monthKey(d.date) === month);
  const [loadError, setLoadError] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [rangeMode, setRangeMode] = useState(false);
  const [rangeStart, setRangeStart] = useState<string | null>(null);
  const [hours, setHours] = useState<Hours>(
    presets[0]
      ? { startTime: toInput(presets[0].startTime), endTime: toInput(presets[0].endTime) }
      : { startTime: "09:00", endTime: "17:00" },
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/admin/availability-overrides?month=${month}`)
      .then(async (res) => {
        const data = (await res.json()) as { days?: DayData[]; error?: string };
        if (cancelled) return;
        if (!res.ok || !data.days) {
          setLoadError(data.error ?? "Couldn't load the calendar.");
          return;
        }
        setLoadError("");
        setDays(data.days);
      })
      .catch(() => {
        if (!cancelled) setLoadError("Couldn't load the calendar.");
      });
    return () => {
      cancelled = true;
    };
  }, [month, refreshKey]);

  function tapDay(date: string) {
    onFocusDate(date);
    setError("");
    if (rangeMode) {
      if (rangeStart === null) {
        setRangeStart(date);
        setSelected((s) => new Set(s).add(date));
        return;
      }
      const span = datesBetween(rangeStart, date).filter((d) => d >= today);
      setSelected((s) => {
        const next = new Set(s);
        span.forEach((d) => next.add(d));
        return next;
      });
      setRangeStart(null);
      return;
    }
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });
  }

  function clearSelection() {
    setSelected(new Set());
    setRangeStart(null);
    setError("");
  }

  async function apply(action: "open" | "closed" | "reset") {
    if (selected.size === 0) return;
    setSaving(true);
    setError("");
    const err = await postJson("/api/admin/availability-overrides", {
      dates: [...selected].sort(),
      action,
      ...(action === "open" ? hours : {}),
    });
    setSaving(false);
    if (err) {
      setError(err);
      return;
    }
    clearSelection();
    onChanged();
  }

  const [y, m] = month.split("-").map(Number);
  const leadingBlanks = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const selectedInMonth = visibleDays.filter((d) => selected.has(d.date)).length;
  const selectedElsewhere = selected.size - selectedInMonth;

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <button
          type="button"
          onClick={() => setMonth((mo) => shiftMonth(mo, -1))}
          disabled={month <= monthKey(today)}
          aria-label="Previous month"
          className="px-2 py-1 text-muted transition-colors hover:text-foreground disabled:opacity-30"
        >
          &larr;
        </button>
        <p className="font-serif text-xl italic text-foreground">
          {formatDay(`${month}-01`, { month: "long", year: "numeric" })}
        </p>
        <button
          type="button"
          onClick={() => setMonth((mo) => shiftMonth(mo, 1))}
          aria-label="Next month"
          className="px-2 py-1 text-muted transition-colors hover:text-foreground"
        >
          &rarr;
        </button>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-2">
        <label className="flex items-center gap-2 text-xs uppercase tracking-[0.15em] text-muted">
          <input
            type="checkbox"
            checked={rangeMode}
            onChange={(e) => {
              setRangeMode(e.target.checked);
              setRangeStart(null);
            }}
          />
          Select a range
        </label>
        {rangeMode && (
          <span className="text-xs text-muted">
            {rangeStart
              ? `From ${formatDay(rangeStart, { month: "short", day: "numeric" })} — tap the last day`
              : "Tap the first day, then the last"}
          </span>
        )}
      </div>

      {loadError ? (
        <p className="text-sm text-red-700">{loadError}</p>
      ) : (
        <div className="grid grid-cols-7 gap-px border border-border bg-border text-center">
          {WEEKDAYS.map((w, i) => (
            <div key={i} className="bg-background py-2 text-[10px] uppercase tracking-[0.15em] text-muted">
              {w}
            </div>
          ))}
          {Array.from({ length: leadingBlanks }, (_, i) => (
            <div key={`blank-${i}`} className="bg-background" />
          ))}
          {visibleDays.map((day) => {
            const past = day.date < today;
            const isSelected = selected.has(day.date);
            const open = day.hours !== null;
            return (
              <button
                key={day.date}
                type="button"
                disabled={past}
                aria-pressed={isSelected}
                aria-label={`${formatDay(day.date, { weekday: "long", month: "long", day: "numeric" })}: ${hoursLabel(day.hours)}${day.hasOverride ? ", changed" : ""}`}
                onClick={() => tapDay(day.date)}
                className={`relative flex min-h-[64px] flex-col items-center justify-start gap-1 p-1 text-xs transition-colors sm:min-h-[84px] sm:p-2 ${
                  isSelected
                    ? "bg-foreground text-background"
                    : open
                      ? "bg-accent/10 text-foreground hover:bg-accent/20"
                      : "bg-background text-muted hover:bg-foreground/5"
                } ${past ? "opacity-40" : ""} ${day.date === today && !isSelected ? "ring-1 ring-inset ring-accent" : ""}`}
              >
                <span className="text-sm">{Number(day.date.slice(8))}</span>
                <span className="hidden leading-tight sm:block">{open ? hoursLabel(day.hours) : ""}</span>
                {open && <span className="block h-1.5 w-1.5 rounded-full bg-accent sm:hidden" />}
                {day.hasOverride && (
                  <span
                    className={`text-[9px] uppercase tracking-[0.1em] ${isSelected ? "text-background" : "text-accent"}`}
                  >
                    changed
                  </span>
                )}
                {day.blockedCount > 0 && (
                  <span className={`text-[9px] ${isSelected ? "text-background" : "text-muted"}`}>
                    {day.blockedCount} blocked
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
      <p className="mt-2 text-xs text-muted">
        Shaded days are open. &ldquo;Changed&rdquo; days ignore your schedules until you reset them.
      </p>

      {selected.size > 0 && (
        <div className="sticky bottom-0 z-10 mt-4 space-y-4 border border-foreground bg-background p-4 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-foreground">
              {selected.size} {selected.size === 1 ? "day" : "days"} selected
              {selectedElsewhere > 0 && (
                <span className="text-muted"> ({selectedElsewhere} in other months)</span>
              )}
            </p>
            <button type="button" onClick={clearSelection} className={BUTTON_TEXT}>
              Clear
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className={LABEL}>Open</span>
            <HoursPicker presets={presets} value={hours} onChange={setHours} idPrefix="bulk" />
            <button type="button" disabled={saving} onClick={() => apply("open")} className={BUTTON_PRIMARY}>
              Open these days
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <button type="button" disabled={saving} onClick={() => apply("closed")} className={BUTTON_PRIMARY}>
              Close these days
            </button>
            <button type="button" disabled={saving} onClick={() => apply("reset")} className={BUTTON_TEXT}>
              Reset to schedule
            </button>
          </div>
          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
