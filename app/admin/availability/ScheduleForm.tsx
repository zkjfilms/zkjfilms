"use client";

import { useState, type FormEvent } from "react";
import {
  addDays,
  blockStartOf,
  upcomingOccurrences,
  weekdayOf,
  type AvailabilitySchedule,
} from "@/lib/schedules";
import {
  BUTTON_PRIMARY,
  BUTTON_TEXT,
  HoursPicker,
  INPUT,
  LABEL,
  formatSpan,
  postJson,
  toInput,
  type Preset,
} from "./availabilityShared";

const DAY_CHIPS = [
  { day: 1, label: "Mon" },
  { day: 2, label: "Tue" },
  { day: 3, label: "Wed" },
  { day: 4, label: "Thu" },
  { day: 5, label: "Fri" },
  { day: 6, label: "Sat" },
  { day: 0, label: "Sun" },
];

const REPEAT_OPTIONS = [
  { value: 1, label: "Every week" },
  { value: 2, label: "Every other week" },
  { value: 3, label: "Every 3 weeks" },
  ...[4, 5, 6, 7, 8].map((n) => ({ value: n, label: `Every ${n} weeks` })),
];

// First date on or after `from` that starts an open stretch of `days`
// (a selected day whose previous day isn't selected) — so a Fri–Sun
// stretch anchors on its Friday and a Sat–Mon one on its Saturday.
function nextBlockStart(from: string, days: number[]): string {
  for (let i = 0; i < 14; i++) {
    const date = addDays(from, i);
    if (days.includes(weekdayOf(date)) && blockStartOf(date, days) === date) return date;
  }
  return from;
}

export default function ScheduleForm({
  schedule,
  presets,
  today,
  onSaved,
  onCancel,
}: {
  schedule: AvailabilitySchedule | null; // null = new
  presets: Preset[];
  today: string;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const defaultHours = presets[0]
    ? { startTime: toInput(presets[0].startTime), endTime: toInput(presets[0].endTime) }
    : { startTime: "09:00", endTime: "17:00" };
  const [name, setName] = useState(schedule?.name ?? "");
  const [days, setDays] = useState<number[]>(schedule?.daysOfWeek ?? [5, 6, 0]);
  const [hours, setHours] = useState(
    schedule
      ? { startTime: toInput(schedule.startTime), endTime: toInput(schedule.endTime) }
      : defaultHours,
  );
  const [everyNWeeks, setEveryNWeeks] = useState(schedule?.everyNWeeks ?? 1);
  const [anchorDate, setAnchorDate] = useState(
    schedule?.anchorDate ?? nextBlockStart(today, [5, 6, 0]),
  );
  const [anchorTouched, setAnchorTouched] = useState(schedule !== null);
  const [endsOn, setEndsOn] = useState(schedule?.endsOn ?? "");
  // Editing a schedule that's already running: apply to every date, or
  // only from a date on (the old version keeps the earlier dates).
  const canSplit = schedule !== null && schedule.startsOn < today;
  const [applyFrom, setApplyFrom] = useState<"all" | "date">("all");
  const [effectiveFrom, setEffectiveFrom] = useState(today);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function toggleDay(day: number) {
    const next = days.includes(day) ? days.filter((d) => d !== day) : [...days, day];
    setDays(next);
    if (!anchorTouched && next.length > 0) setAnchorDate(nextBlockStart(today, next));
  }

  // The cycle counts from the first day of the stretch the picked day is in.
  const anchor = days.length > 0 ? blockStartOf(anchorDate, days) : anchorDate;
  // A new schedule starts at its first open day. An edit keeps its start
  // date — only moving the first open day earlier than it extends it
  // (a split copy keeps its old anchor, so it never reaches back).
  const startsOn =
    schedule && !(anchorDate !== schedule.anchorDate && anchor < schedule.startsOn)
      ? schedule.startsOn
      : anchor;
  const preview: AvailabilitySchedule | null =
    days.length > 0 && anchorDate && days.includes(weekdayOf(anchorDate))
      ? {
          name,
          daysOfWeek: days,
          startTime: hours.startTime,
          endTime: hours.endTime,
          everyNWeeks,
          anchorDate: anchor,
          startsOn: canSplit && applyFrom === "date" && effectiveFrom > startsOn ? effectiveFrom : startsOn,
          endsOn: endsOn || null,
          active: true,
        }
      : null;
  const nextBlocks = preview ? upcomingOccurrences(preview, today, 4) : [];

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    if (days.length === 0) return setError("Pick at least one day.");
    if (!days.includes(weekdayOf(anchorDate))) {
      return setError("The first open day must fall on one of the selected days.");
    }
    setSaving(true);
    const body = {
      name: name.trim() || "Open hours",
      daysOfWeek: days,
      startTime: hours.startTime,
      endTime: hours.endTime,
      everyNWeeks,
      anchorDate: anchor,
      startsOn,
      endsOn: endsOn || null,
      active: schedule?.active ?? true,
      ...(canSplit && applyFrom === "date" ? { effectiveFrom } : {}),
    };
    const err = schedule?.id
      ? await postJson(`/api/admin/availability-schedules/${schedule.id}`, body, "PATCH")
      : await postJson("/api/admin/availability-schedules", body);
    setSaving(false);
    if (err) return setError(err);
    onSaved();
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6 border border-border bg-background p-5 sm:p-6">
      <p className="font-serif text-xl italic text-foreground">
        {schedule ? "Edit schedule" : "New schedule"}
      </p>

      <label className="block">
        <span className={LABEL}>Name</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Studio weekends"
          maxLength={80}
          className={`${INPUT} mt-1 block w-full`}
        />
      </label>

      <fieldset>
        <legend className={LABEL}>Days</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {DAY_CHIPS.map(({ day, label }) => {
            const on = days.includes(day);
            return (
              <button
                key={day}
                type="button"
                aria-pressed={on}
                onClick={() => toggleDay(day)}
                className={`min-w-[3.25rem] border px-3 py-2 text-xs uppercase tracking-[0.15em] transition-colors ${
                  on
                    ? "border-foreground bg-foreground text-background"
                    : "border-border text-muted hover:border-foreground hover:text-foreground"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </fieldset>

      <div>
        <span className={LABEL}>Hours</span>
        <div className="mt-2">
          <HoursPicker presets={presets} value={hours} onChange={setHours} idPrefix="schedule" />
        </div>
      </div>

      <div className="grid gap-6 sm:grid-cols-2">
        <label className="block">
          <span className={LABEL}>Repeats</span>
          <select
            value={everyNWeeks}
            onChange={(e) => setEveryNWeeks(Number(e.target.value))}
            className={`${INPUT} mt-1 block w-full`}
          >
            {REPEAT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={LABEL}>First open day</span>
          <input
            type="date"
            value={anchorDate}
            onChange={(e) => {
              setAnchorDate(e.target.value);
              setAnchorTouched(true);
            }}
            className={`${INPUT} mt-1 block w-full`}
          />
          {everyNWeeks > 1 && (
            <span className="mt-1 block text-xs text-muted">
              The first day of an open stretch &mdash; e.g. the Friday of an open weekend. The
              cycle counts from here.
            </span>
          )}
          {anchor !== anchorDate && (
            <span className="mt-1 block text-xs text-accent">
              Counts from {formatSpan(anchor, anchor)}, the start of that stretch.
            </span>
          )}
        </label>
      </div>

      <label className="block sm:w-1/2">
        <span className={LABEL}>Ends (optional)</span>
        <input
          type="date"
          value={endsOn}
          min={anchorDate}
          onChange={(e) => setEndsOn(e.target.value)}
          className={`${INPUT} mt-1 block w-full`}
        />
        {endsOn && (
          <button type="button" onClick={() => setEndsOn("")} className={`${BUTTON_TEXT} mt-2`}>
            No end date
          </button>
        )}
      </label>

      {canSplit && (
        <fieldset className="space-y-2">
          <legend className={LABEL}>Apply this change to</legend>
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input
              type="radio"
              name="apply-from"
              checked={applyFrom === "all"}
              onChange={() => setApplyFrom("all")}
            />
            All dates
          </label>
          <label className="flex flex-wrap items-center gap-2 text-sm text-foreground">
            <input
              type="radio"
              name="apply-from"
              checked={applyFrom === "date"}
              onChange={() => setApplyFrom("date")}
            />
            Dates from
            <input
              type="date"
              value={effectiveFrom}
              min={today}
              onChange={(e) => {
                setEffectiveFrom(e.target.value);
                setApplyFrom("date");
              }}
              className={INPUT}
            />
            on (earlier dates keep the current hours)
          </label>
        </fieldset>
      )}

      {nextBlocks.length > 0 && (
        <div className="border-t border-border pt-4">
          <p className={LABEL}>Next open</p>
          <ul className="mt-2 space-y-1 text-sm text-foreground">
            {nextBlocks.map((b) => (
              <li key={b.start}>{formatSpan(b.start, b.end)}</li>
            ))}
          </ul>
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-4">
        <button type="submit" disabled={saving} className={BUTTON_PRIMARY}>
          {saving ? "Saving…" : "Save schedule"}
        </button>
        <button type="button" onClick={onCancel} className={BUTTON_TEXT}>
          Cancel
        </button>
      </div>
    </form>
  );
}
