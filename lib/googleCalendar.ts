import { google } from "googleapis";
import { getSupabaseClient } from "@/lib/supabase";
import { requireEnv } from "@/lib/env";
import { oneRel } from "@/lib/relations";
import { isBusyCacheStale } from "@/lib/scheduling";

function getGoogleOAuthClient() {
  return new google.auth.OAuth2(
    requireEnv("GOOGLE_OAUTH_CLIENT_ID"),
    requireEnv("GOOGLE_OAUTH_CLIENT_SECRET"),
    requireEnv("GOOGLE_OAUTH_REDIRECT_URI"),
  );
}

const SCOPES = ["https://www.googleapis.com/auth/calendar"];

export function getGoogleAuthUrl(state: string): string {
  const client = getGoogleOAuthClient();
  return client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent", // forces a refresh_token even on a re-connect
    scope: SCOPES,
    state,
  });
}

export async function exchangeCodeAndStoreTokens(code: string): Promise<void> {
  const client = getGoogleOAuthClient();
  const { tokens } = await client.getToken(code);
  const supabase = getSupabaseClient();
  const { error } = await supabase
    .from("google_calendar_sync")
    .update({
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token ?? undefined,
      token_expires_at: tokens.expiry_date ? new Date(tokens.expiry_date).toISOString() : null,
      connected: true,
    })
    .eq("id", true);
  if (error) throw error;
}

// Returns an authenticated client, refreshing the access token first if
// it's expired — googleapis' OAuth2 client does this automatically once
// given both tokens, but only if we hand it the stored refresh_token.
async function getAuthenticatedGoogleClient() {
  const supabase = getSupabaseClient();
  const { data: sync } = await supabase.from("google_calendar_sync").select("*").single();
  if (!sync?.connected || !sync.refresh_token) return null;

  const client = getGoogleOAuthClient();
  client.setCredentials({
    access_token: sync.access_token ?? undefined,
    refresh_token: sync.refresh_token,
    expiry_date: sync.token_expires_at ? new Date(sync.token_expires_at).getTime() : undefined,
  });

  client.on("tokens", async (tokens) => {
    // googleapis fires this when it silently refreshes an expired access
    // token — persist the new one so we're not re-refreshing every call.
    if (tokens.access_token) {
      const { error } = await supabase
        .from("google_calendar_sync")
        .update({
          access_token: tokens.access_token,
          token_expires_at: tokens.expiry_date ? new Date(tokens.expiry_date).toISOString() : null,
        })
        .eq("id", true);
      if (error) {
        // Nothing to throw into here — this callback has no caller to
        // catch it. Log it: if this write is silently lost, we keep
        // using a token Google has already rotated out from under us.
        console.error("Failed to persist refreshed Google Calendar access token:", error);
      }
    }
  });

  return client;
}

type BookingForCalendar = {
  client_name: string;
  notes: string | null;
  start_time: string;
  end_time: string;
  appointment_types: { name: string } | { name: string }[] | null;
  // Invoice bookings can be on location; everything else is at the studio
  // and leaves this unset.
  location?: string | null;
};

function typeNameFor(booking: BookingForCalendar): string {
  return oneRel(booking.appointment_types)?.name ?? "Appointment";
}

export async function pushBookingToGoogleCalendar(booking: BookingForCalendar): Promise<string | null> {
  const client = await getAuthenticatedGoogleClient();
  if (!client) return null; // not connected — not an error, just nothing to do

  const calendar = google.calendar({ version: "v3", auth: client });
  const response = await calendar.events.insert({
    calendarId: "primary",
    requestBody: {
      summary: `${typeNameFor(booking)} — ${booking.client_name}`,
      description: booking.notes ?? undefined,
      location: booking.location ?? undefined,
      start: { dateTime: booking.start_time },
      end: { dateTime: booking.end_time },
    },
  });
  return response.data.id ?? null;
}

export async function deleteGoogleCalendarEvent(eventId: string): Promise<void> {
  const client = await getAuthenticatedGoogleClient();
  if (!client) return;
  const calendar = google.calendar({ version: "v3", auth: client });
  try {
    await calendar.events.delete({ calendarId: "primary", eventId });
  } catch (err) {
    // Event already gone (manually deleted from Calendar, or never
    // created because Calendar wasn't connected at booking time) — not
    // fatal, cancellation must still succeed.
    console.error("Failed to delete Google Calendar event (continuing):", err);
  }
}

// Google's freebusy.query rejects any single request spanning more than
// ~92-95 days ("The requested time range is too long") — discovered via
// live testing against a real connected Calendar, since this was
// previously untestable (Google Calendar was disconnected in every
// environment through Task 24). 90 days keeps a safety margin under that
// undocumented boundary.
const FREEBUSY_CHUNK_DAYS = 90;
const FREEBUSY_TOTAL_DAYS = 400; // ~13 months out, comfortably past any realistic max-advance-days setting

// Records the last error (or clears it) so admin can see a broken connection.
export async function pullBusyBlocks(): Promise<{ synced: boolean; count: number }> {
  try {
    const result = await pullBusyBlocksInner();
    if (result.synced) {
      await getSupabaseClient().from("google_calendar_sync").update({ last_error: null, last_error_at: null }).eq("id", true);
    }
    return result;
  } catch (err) {
    try {
      await getSupabaseClient()
        .from("google_calendar_sync")
        .update({
          last_error: (err instanceof Error ? err.message : String(err)).slice(0, 500),
          last_error_at: new Date().toISOString(),
        })
        .eq("id", true);
    } catch (recordErr) {
      console.error("Couldn't record Google Calendar sync error:", recordErr);
    }
    throw err;
  }
}

async function pullBusyBlocksInner(): Promise<{ synced: boolean; count: number }> {
  const client = await getAuthenticatedGoogleClient();
  if (!client) return { synced: false, count: 0 };

  const calendar = google.calendar({ version: "v3", auth: client });
  const rangeStart = Date.now();

  // The chunks are independent, so query them in parallel — this also runs
  // inline on booking-page reads (ensureFreshBusyBlocks), where latency shows.
  const chunks: { timeMin: string; timeMax: string }[] = [];
  for (let offsetDays = 0; offsetDays < FREEBUSY_TOTAL_DAYS; offsetDays += FREEBUSY_CHUNK_DAYS) {
    const chunkEndDays = Math.min(offsetDays + FREEBUSY_CHUNK_DAYS, FREEBUSY_TOTAL_DAYS);
    chunks.push({
      timeMin: new Date(rangeStart + offsetDays * 24 * 60 * 60 * 1000).toISOString(),
      timeMax: new Date(rangeStart + chunkEndDays * 24 * 60 * 60 * 1000).toISOString(),
    });
  }
  const responses = await Promise.all(
    chunks.map((c) => calendar.freebusy.query({ requestBody: { ...c, items: [{ id: "primary" }] } })),
  );
  const busy = responses.flatMap((r) => r.data.calendars?.primary?.busy ?? []);

  const supabase = getSupabaseClient();
  // Wholesale replace, never incremental — see the spec's rationale (a
  // deleted calendar event must not leave a stale row behind). Insert the
  // new snapshot first, then delete older rows, so a booking-page read in
  // between never sees an empty cache. Two overlapping syncs can leave both
  // snapshots for a while, which only over-blocks until the next sync.
  const stamp = new Date().toISOString();
  const rows = busy
    .filter((b): b is { start: string; end: string } => Boolean(b.start && b.end))
    .map((b) => ({ start_time: b.start, end_time: b.end, synced_at: stamp }));
  if (rows.length > 0) {
    const { error: insertError } = await supabase.from("google_busy_blocks_cache").insert(rows);
    if (insertError) throw insertError;
  }
  const { error: deleteError } = await supabase.from("google_busy_blocks_cache").delete().lt("synced_at", stamp);
  if (deleteError) throw deleteError;

  await supabase.from("google_calendar_sync").update({ last_synced_at: stamp }).eq("id", true);

  return { synced: true, count: busy.length };
}

// Booking pages call this before reading the busy-block cache. GitHub's
// scheduled sync runs hours apart in practice, so a stale cache is
// refreshed inline. A failure only logs: availability still renders from
// the last snapshot rather than erroring the booking page.
export async function ensureFreshBusyBlocks(): Promise<void> {
  try {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from("google_calendar_sync")
      .select("connected, last_synced_at")
      .single();
    if (error || !data?.connected) return;
    if (!isBusyCacheStale(data.last_synced_at)) return;
    await pullBusyBlocks();
  } catch (err) {
    console.error("Inline Google Calendar refresh failed (using cached busy blocks):", err);
  }
}
