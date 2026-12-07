"use client";

import { useCallback, useEffect, useState, type ChangeEvent } from "react";
import BlockOffTimePanel from "./BlockOffTimePanel";
import AvailabilityEditor from "./AvailabilityEditor";
import DayView from "./DayView";
import SchedulesPanel from "./SchedulesPanel";
import AvailabilityCalendar from "./AvailabilityCalendar";
import DayChangesList from "./DayChangesList";
import { subscribeToSchedulingChannel } from "@/lib/supabaseBrowser";
import { BUSINESS_TIME_ZONE } from "@/lib/scheduling";
import type { DayChange, HoursConfig } from "./availabilityShared";

type GoogleStatus = "loading" | "connected" | "disconnected" | "error";

function businessToday(): string {
  // en-CA formats as YYYY-MM-DD.
  return new Date().toLocaleDateString("en-CA", { timeZone: BUSINESS_TIME_ZONE });
}

function formatSyncedAt(iso: string): string {
  return new Date(iso).toLocaleString("en-US", {
    timeZone: BUSINESS_TIME_ZONE,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function SectionHeading({ title, note }: { title: string; note?: string }) {
  return (
    <div className="mb-5">
      <h2 className="font-serif text-2xl italic text-foreground">{title}</h2>
      {note && <p className="mt-1 text-sm text-muted">{note}</p>}
    </div>
  );
}

export default function AvailabilityOverviewClient() {
  const [selectedDate, setSelectedDate] = useState(businessToday());
  const [blockOffOpen, setBlockOffOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [config, setConfig] = useState<HoursConfig | null>(null);
  const [dayChanges, setDayChanges] = useState<DayChange[]>([]);
  const [configError, setConfigError] = useState("");
  const [googleStatus, setGoogleStatus] = useState<GoogleStatus>("loading");
  const [googleLastSynced, setGoogleLastSynced] = useState<string | null>(null);

  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const today = businessToday();
        const [configRes, changesRes] = await Promise.all([
          fetch("/api/admin/availability-schedules"),
          fetch(`/api/admin/availability-overrides?upcoming=${today}`),
        ]);
        if (!configRes.ok || !changesRes.ok) throw new Error("load failed");
        const configData = (await configRes.json()) as HoursConfig;
        const changesData = (await changesRes.json()) as { overrides: DayChange[] };
        if (cancelled) return;
        setConfig(configData);
        setDayChanges(changesData.overrides);
        setConfigError("");
      } catch {
        if (!cancelled) setConfigError("Couldn’t load your hours. Refresh to try again.");
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  useEffect(() => {
    let cancelled = false;
    async function loadGoogleStatus() {
      try {
        const res = await fetch("/api/admin/google/status");
        if (!res.ok) throw new Error("Failed to load Google Calendar status.");
        const data = (await res.json()) as { connected: boolean; lastSyncedAt: string | null };
        if (cancelled) return;
        setGoogleStatus(data.connected ? "connected" : "disconnected");
        setGoogleLastSynced(data.lastSyncedAt);
      } catch {
        if (!cancelled) setGoogleStatus("error");
      }
    }
    loadGoogleStatus();
    return () => {
      cancelled = true;
    };
  }, []);

  // Bookings or availability changed elsewhere (a client booking, another
  // admin tab) — reload everything on this page.
  useEffect(() => subscribeToSchedulingChannel(refresh), [refresh]);

  function handleDateInputChange(e: ChangeEvent<HTMLInputElement>) {
    if (e.target.value) setSelectedDate(e.target.value);
  }

  return (
    <div>
      <section className="mb-10 flex flex-wrap items-center justify-between gap-4 border border-border bg-background p-4">
        <div>
          <p className="text-xs uppercase tracking-[0.2em] text-muted">Google Calendar</p>
          {googleStatus === "loading" && (
            <p className="mt-1 text-sm text-muted">Checking connection…</p>
          )}
          {googleStatus === "error" && (
            <p className="mt-1 text-sm text-red-700">Couldn&rsquo;t check connection.</p>
          )}
          {googleStatus === "disconnected" && (
            <p className="mt-1 text-sm text-muted">Not connected</p>
          )}
          {googleStatus === "connected" && (
            <p className="mt-1 text-sm text-foreground">
              Connected
              {googleLastSynced && (
                <span className="ml-2 text-xs text-muted">
                  Last synced {formatSyncedAt(googleLastSynced)}
                </span>
              )}
            </p>
          )}
        </div>
        {googleStatus === "disconnected" && (
          <a
            href="/api/admin/google/connect"
            className="border border-foreground px-6 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background"
          >
            Connect Google Calendar
          </a>
        )}
      </section>

      <div className="mb-12 flex flex-wrap items-center gap-6">
        <button
          type="button"
          onClick={() => setBlockOffOpen(true)}
          className="border border-foreground px-6 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background"
        >
          Block off time
        </button>
        <button
          type="button"
          onClick={() => setEditorOpen(true)}
          className="text-xs uppercase tracking-[0.2em] text-muted underline underline-offset-4 transition-colors hover:text-foreground"
        >
          Booking limits
        </button>
      </div>

      {configError && <p className="mb-8 text-sm text-red-700">{configError}</p>}

      <section className="mb-14">
        <SectionHeading
          title="Recurring hours"
          note="Your regular open days. Skip a weekend, shift the cycle or change hours here — no need to edit days one by one."
        />
        {config ? (
          <SchedulesPanel config={config} dayChanges={dayChanges} onChanged={refresh} />
        ) : (
          !configError && <p className="text-sm text-muted">Loading…</p>
        )}
      </section>

      <section className="mb-14">
        <SectionHeading
          title="Calendar"
          note="Tap days (or turn on “Select a range”) to open, close or reset them in one go."
        />
        {config && (
          <>
            <AvailabilityCalendar
              today={config.today}
              presets={config.presets}
              refreshKey={refreshKey}
              onChanged={refresh}
              onFocusDate={setSelectedDate}
            />
            <div className="mt-8">
              <DayChangesList dayChanges={dayChanges} onChanged={refresh} />
            </div>
          </>
        )}
      </section>

      <section>
        <SectionHeading title="Day view" />
        <div className="mb-6 flex flex-wrap items-center gap-3">
          <label htmlFor="day-view-date" className="text-xs uppercase tracking-[0.15em] text-muted">
            Date
          </label>
          <input
            id="day-view-date"
            type="date"
            value={selectedDate}
            onChange={handleDateInputChange}
            className="border-b border-border bg-transparent py-1 text-sm text-foreground outline-none focus:border-accent"
          />
        </div>
        <DayView date={selectedDate} refreshKey={refreshKey} />
      </section>

      {blockOffOpen && (
        <BlockOffTimePanel
          initialDate={selectedDate}
          onSaved={refresh}
          onClose={() => setBlockOffOpen(false)}
        />
      )}
      <AvailabilityEditor
        open={editorOpen}
        onClose={() => {
          setEditorOpen(false);
          refresh();
        }}
      />
    </div>
  );
}
