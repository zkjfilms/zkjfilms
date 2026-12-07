"use client";

import { useState } from "react";
import {
  addDays,
  describeSchedule,
  upcomingOccurrences,
  type AvailabilitySchedule,
} from "@/lib/schedules";
import ScheduleForm from "./ScheduleForm";
import {
  BUTTON_PRIMARY,
  BUTTON_TEXT,
  INPUT,
  LABEL,
  formatDay,
  formatSpan,
  hoursLabel,
  postJson,
  toInput,
  type DayChange,
  type HoursConfig,
  type Preset,
} from "./availabilityShared";

type Editing = { kind: "new" } | { kind: "edit"; schedule: AvailabilitySchedule } | null;

export default function SchedulesPanel({
  config,
  dayChanges,
  onChanged,
}: {
  config: HoursConfig;
  dayChanges: DayChange[];
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState<Editing>(null);
  const [showSettings, setShowSettings] = useState(false);

  return (
    <div className="space-y-6">
      {config.schedules.length === 0 && !editing && (
        <p className="text-sm text-muted">
          No recurring hours yet &mdash; clients can only book days you open on the calendar
          below.
        </p>
      )}

      {config.schedules.map((schedule) =>
        editing?.kind === "edit" && editing.schedule.id === schedule.id ? (
          <ScheduleForm
            key={schedule.id}
            schedule={schedule}
            presets={config.presets}
            today={config.today}
            onSaved={() => {
              setEditing(null);
              onChanged();
            }}
            onCancel={() => setEditing(null)}
          />
        ) : (
          <ScheduleCard
            key={schedule.id}
            schedule={schedule}
            today={config.today}
            dayChanges={dayChanges}
            onEdit={() => setEditing({ kind: "edit", schedule })}
            onChanged={onChanged}
          />
        ),
      )}

      {editing?.kind === "new" ? (
        <ScheduleForm
          schedule={null}
          presets={config.presets}
          today={config.today}
          onSaved={() => {
            setEditing(null);
            onChanged();
          }}
          onCancel={() => setEditing(null)}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-6">
          <button type="button" onClick={() => setEditing({ kind: "new" })} className={BUTTON_PRIMARY}>
            Add schedule
          </button>
          <button
            type="button"
            onClick={() => setShowSettings((v) => !v)}
            aria-expanded={showSettings}
            className={BUTTON_TEXT}
          >
            {showSettings ? "Hide saved hours & footer" : "Saved hours & footer wording"}
          </button>
        </div>
      )}

      {showSettings && (
        <div className="grid gap-8 border border-border bg-background p-5 sm:grid-cols-2 sm:p-6">
          <PresetsEditor presets={config.presets} onSaved={onChanged} />
          <FooterWording config={config} onSaved={onChanged} />
        </div>
      )}
    </div>
  );
}

function ScheduleCard({
  schedule,
  today,
  dayChanges,
  onEdit,
  onChanged,
}: {
  schedule: AvailabilitySchedule;
  today: string;
  dayChanges: DayChange[];
  onEdit: () => void;
  onChanged: () => void;
}) {
  const [shown, setShown] = useState(4);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const changeByDate = new Map(dayChanges.map((c) => [c.date, c]));
  const ended = schedule.endsOn !== null && schedule.endsOn < today;
  const blocks = schedule.active && !ended ? upcomingOccurrences(schedule, today, shown) : [];

  async function run(key: string, action: () => Promise<string | null>) {
    setBusy(key);
    setError("");
    const err = await action();
    setBusy(null);
    if (err) setError(err);
    else onChanged();
  }

  const scheduleBody = (patch: Partial<AvailabilitySchedule>) => ({
    ...schedule,
    startTime: toInput(schedule.startTime),
    endTime: toInput(schedule.endTime),
    ...patch,
  });

  return (
    <div className="border border-border bg-background p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-serif text-xl italic text-foreground">
            {schedule.name}
            {!schedule.active && (
              <span className="ml-3 align-middle text-[10px] not-italic uppercase tracking-[0.2em] text-accent">
                Paused
              </span>
            )}
            {ended && (
              <span className="ml-3 align-middle text-[10px] not-italic uppercase tracking-[0.2em] text-muted">
                Ended
              </span>
            )}
          </p>
          <p className="mt-1 text-sm text-foreground">{describeSchedule(schedule)}</p>
          <p className="mt-1 text-xs text-muted">
            From {formatDay(schedule.startsOn, { month: "short", day: "numeric", year: "numeric" })}
            {schedule.endsOn
              ? ` until ${formatDay(schedule.endsOn, { month: "short", day: "numeric", year: "numeric" })}`
              : " · no end date"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <button type="button" onClick={onEdit} className={BUTTON_TEXT}>
            Edit
          </button>
          {schedule.everyNWeeks > 1 && schedule.active && !ended && (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() =>
                run("shift", () =>
                  postJson(
                    `/api/admin/availability-schedules/${schedule.id}`,
                    scheduleBody({ anchorDate: addDays(schedule.anchorDate, 7) }),
                    "PATCH",
                  ),
                )
              }
              title="Move the whole cycle one week later"
              className={BUTTON_TEXT}
            >
              Shift a week
            </button>
          )}
          <button
            type="button"
            disabled={busy !== null}
            onClick={() =>
              run("pause", () =>
                postJson(
                  `/api/admin/availability-schedules/${schedule.id}`,
                  scheduleBody({ active: !schedule.active }),
                  "PATCH",
                ),
              )
            }
            className={BUTTON_TEXT}
          >
            {schedule.active ? "Pause" : "Resume"}
          </button>
          {confirmDelete ? (
            <span className="flex items-center gap-3 text-xs text-foreground">
              Delete for good?
              <button
                type="button"
                disabled={busy !== null}
                onClick={() =>
                  run("delete", () =>
                    postJson(`/api/admin/availability-schedules/${schedule.id}`, undefined, "DELETE"),
                  )
                }
                className="text-xs uppercase tracking-[0.15em] text-red-700 underline underline-offset-4"
              >
                Delete
              </button>
              <button type="button" onClick={() => setConfirmDelete(false)} className={BUTTON_TEXT}>
                Keep
              </button>
            </span>
          ) : (
            <button type="button" onClick={() => setConfirmDelete(true)} className={BUTTON_TEXT}>
              Delete
            </button>
          )}
        </div>
      </div>

      {blocks.length > 0 && (
        <div className="mt-5 border-t border-border pt-4">
          <p className={LABEL}>Coming up</p>
          <ul className="mt-2 divide-y divide-border">
            {blocks.map((block) => {
              const changes = block.dates.map((d) => changeByDate.get(d));
              const skipped = changes.every((c) => c?.isClosed);
              const changed = !skipped && changes.some((c) => c !== undefined);
              const key = block.start;
              return (
                <li key={key} className="flex flex-wrap items-center justify-between gap-3 py-2">
                  <span className={`text-sm ${skipped ? "text-muted line-through" : "text-foreground"}`}>
                    {formatSpan(block.start, block.end)}
                    {!skipped && (
                      <span className="ml-2 text-xs text-muted">
                        {hoursLabel({ startTime: schedule.startTime, endTime: schedule.endTime })}
                      </span>
                    )}
                    {changed && (
                      <span className="ml-2 text-[10px] uppercase tracking-[0.15em] text-accent">
                        Has day changes
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() =>
                      run(key, () =>
                        postJson("/api/admin/availability-overrides", {
                          dates: block.dates,
                          action: skipped ? "reset" : "closed",
                        }),
                      )
                    }
                    className={BUTTON_TEXT}
                  >
                    {busy === key ? "Saving…" : skipped ? "Restore" : "Skip"}
                  </button>
                </li>
              );
            })}
          </ul>
          <button type="button" onClick={() => setShown((n) => n + 4)} className={`${BUTTON_TEXT} mt-3`}>
            Show more
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}

function PresetsEditor({ presets, onSaved }: { presets: Preset[]; onSaved: () => void }) {
  const [rows, setRows] = useState(
    presets.map((p) => ({ name: p.name, startTime: toInput(p.startTime), endTime: toInput(p.endTime) })),
  );
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState("");

  function update(i: number, patch: Partial<(typeof rows)[number]>) {
    setRows((r) => r.map((row, j) => (j === i ? { ...row, ...patch } : row)));
    setStatus("idle");
  }

  async function save() {
    setStatus("saving");
    setError("");
    const err = await postJson("/api/admin/hours-presets", rows, "PUT");
    if (err) {
      setError(err);
      setStatus("idle");
      return;
    }
    setStatus("saved");
    onSaved();
  }

  return (
    <div>
      <p className={LABEL}>Saved hours</p>
      <p className="mt-1 text-xs text-muted">Pick these instead of typing times.</p>
      <ul className="mt-3 space-y-3">
        {rows.map((row, i) => (
          <li key={i} className="flex flex-wrap items-center gap-2">
            <input
              aria-label="Name"
              value={row.name}
              maxLength={40}
              onChange={(e) => update(i, { name: e.target.value })}
              placeholder="Studio day"
              className={`${INPUT} w-32`}
            />
            <input
              type="time"
              aria-label="Start time"
              value={row.startTime}
              onChange={(e) => update(i, { startTime: e.target.value })}
              className={INPUT}
            />
            <span className="text-muted">to</span>
            <input
              type="time"
              aria-label="End time"
              value={row.endTime}
              onChange={(e) => update(i, { endTime: e.target.value })}
              className={INPUT}
            />
            <button
              type="button"
              aria-label={`Remove ${row.name || "saved hours"}`}
              onClick={() => {
                setRows((r) => r.filter((_, j) => j !== i));
                setStatus("idle");
              }}
              className="px-1 text-lg leading-none text-muted hover:text-foreground"
            >
              &times;
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <button
          type="button"
          onClick={() => {
            setRows((r) => [...r, { name: "", startTime: "09:00", endTime: "17:00" }]);
            setStatus("idle");
          }}
          className={BUTTON_TEXT}
        >
          Add
        </button>
        <button type="button" onClick={save} disabled={status === "saving"} className={BUTTON_PRIMARY}>
          {status === "saving" ? "Saving…" : status === "saved" ? "Saved" : "Save"}
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}

function FooterWording({ config, onSaved }: { config: HoursConfig; onSaved: () => void }) {
  const [text, setText] = useState(config.hoursDisplayText);
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState("");

  async function save() {
    setStatus("saving");
    setError("");
    const err = await postJson("/api/admin/studio-hours", { text }, "PUT");
    if (err) {
      setError(err);
      setStatus("idle");
      return;
    }
    setStatus("saved");
    onSaved();
  }

  return (
    <div>
      <label className="block">
        <span className={LABEL}>Footer &ldquo;Studio Hours&rdquo;</span>
        <input
          value={text}
          maxLength={160}
          onChange={(e) => {
            setText(e.target.value);
            setStatus("idle");
          }}
          placeholder={config.generatedHoursText}
          className={`${INPUT} mt-2 block w-full`}
        />
      </label>
      <p className="mt-2 text-xs text-muted">
        Leave blank to use the wording from your schedules: &ldquo;{config.generatedHoursText}&rdquo;
      </p>
      <button type="button" onClick={save} disabled={status === "saving"} className={`${BUTTON_PRIMARY} mt-4`}>
        {status === "saving" ? "Saving…" : status === "saved" ? "Saved" : "Save"}
      </button>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
