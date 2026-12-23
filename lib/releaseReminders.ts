// Couples sessions: signing reminders for partner copies, and the owner's
// alert when a session is within 24 hours and its releases aren't all signed.
// Both ride along on the hourly session-reminders job and are claim-then-send
// (a timestamp is set first, and cleared again if the send fails).
import { getSupabaseClient } from "@/lib/supabase";
import { sendDocumentEmail } from "@/lib/documents/delivery";
import { sendOwnerNote } from "@/lib/email";
import { recordEmail, withEmailRefs } from "@/lib/emailLog";
import { formatBusinessDateTime } from "@/lib/format";
import { oneRel } from "@/lib/relations";
import { progressLabel, releaseProgress } from "@/lib/releaseProgress";
import { SITE_URL } from "@/lib/seo";

const DAY_MS = 24 * 60 * 60 * 1000;

type PartnerDoc = { id: string; booking_id: string | null; series_id: string | null };
type SessionRow = { id: string; series_id: string | null; start_time: string };

/** The next confirmed, still-upcoming session a document belongs to. Pure. */
export function nextSessionFor<T extends SessionRow>(doc: PartnerDoc, sessions: T[], nowIso: string): T | null {
  const mine = sessions
    .filter((b) => b.id === doc.booking_id || (doc.series_id !== null && b.series_id === doc.series_id))
    .filter((b) => b.start_time > nowIso)
    .sort((a, b) => a.start_time.localeCompare(b.start_time));
  return mine[0] ?? null;
}

/** Emails each unsigned partner copy once, 2 days before its session (the
 *  same mark as the client's session reminder). With `bookingId`, reminds
 *  that booking's unsigned partner copies now, even if already reminded. */
export async function sendDuePartnerReminders(
  options: { bookingId?: string } = {},
): Promise<{ sent: number; failed: number }> {
  const supabase = getSupabaseClient();
  const now = new Date();
  const nowIso = now.toISOString();
  let query = supabase
    .from("contracts")
    .select("id, booking_id, series_id")
    .eq("signer_role", "partner")
    .eq("signed", false)
    .is("voided_at", null)
    .not("client_email", "is", null)
    .not("booking_id", "is", null);
  if (!options.bookingId) query = query.is("reminder_sent_at", null);
  const { data: docs, error } = await query;
  if (error) throw error;
  let partnerDocs = (docs ?? []) as PartnerDoc[];
  if (partnerDocs.length === 0) return { sent: 0, failed: 0 };

  const ids = [...new Set(partnerDocs.map((d) => d.booking_id).filter((x): x is string => !!x))];
  const seriesIds = [...new Set(partnerDocs.map((d) => d.series_id).filter((x): x is string => !!x))];
  const filter = [`id.in.(${ids.join(",")})`, ...(seriesIds.length ? [`series_id.in.(${seriesIds.join(",")})`] : [])].join(",");
  const { data: sessions, error: sessionsError } = await supabase
    .from("bookings")
    .select("id, series_id, start_time")
    .eq("status", "confirmed")
    .gt("start_time", nowIso)
    .or(filter);
  if (sessionsError) throw sessionsError;

  if (options.bookingId) {
    const target = (sessions ?? []).find((b) => b.id === options.bookingId);
    partnerDocs = partnerDocs.filter(
      (d) => d.booking_id === options.bookingId || (!!target?.series_id && d.series_id === target.series_id),
    );
  }

  const dueBy = new Date(now.getTime() + 2 * DAY_MS).toISOString();
  let sent = 0;
  let failed = 0;
  for (const doc of partnerDocs) {
    const session = nextSessionFor(doc, (sessions ?? []) as SessionRow[], nowIso);
    if (!session) continue;
    if (!options.bookingId && session.start_time > dueBy) continue;
    const stamp = new Date().toISOString();
    let claim = supabase.from("contracts").update({ reminder_sent_at: stamp }).eq("id", doc.id);
    if (!options.bookingId) claim = claim.is("reminder_sent_at", null);
    const { data: claimed, error: claimError } = await claim.select("id");
    if (claimError || (claimed ?? []).length === 0) {
      if (claimError) console.error(`partner reminder: claim failed for ${doc.id}:`, claimError);
      continue;
    }
    const result = await sendDocumentEmail(doc.id, { reminder: true });
    if (result.ok) {
      sent += 1;
    } else {
      failed += 1;
      console.error(`partner reminder: send failed for ${doc.id}:`, result.error);
      await supabase.from("contracts").update({ reminder_sent_at: null }).eq("id", doc.id).eq("reminder_sent_at", stamp);
    }
  }
  return { sent, failed };
}

type AlertBooking = {
  id: string;
  series_id: string | null;
  client_name: string;
  start_time: string;
  appointment_types: TypeRel | TypeRel[] | null;
};
type TypeRel = { name: string; booking_document: string | null; couples: boolean | null };

/** One email to the owner listing sessions starting within 24 hours whose
 *  releases (every signer's copy) aren't all signed. Each booking is alerted
 *  once. */
export async function sendDueReleaseAlerts(): Promise<{ alerted: number }> {
  const supabase = getSupabaseClient();
  const now = new Date();
  const { data, error } = await supabase
    .from("bookings")
    .select("id, series_id, client_name, start_time, appointment_types(name, booking_document, couples)")
    .eq("status", "confirmed")
    .is("release_alert_sent_at", null)
    .gt("start_time", now.toISOString())
    .lte("start_time", new Date(now.getTime() + DAY_MS).toISOString())
    .order("start_time", { ascending: true });
  if (error) throw error;
  const due = ((data ?? []) as AlertBooking[]).filter((b) => oneRel(b.appointment_types)?.booking_document);
  if (due.length === 0) return { alerted: 0 };

  const ids = due.map((b) => b.id);
  const seriesIds = [...new Set(due.map((b) => b.series_id).filter((x): x is string => !!x))];
  const filter = [`booking_id.in.(${ids.join(",")})`, ...(seriesIds.length ? [`series_id.in.(${seriesIds.join(",")})`] : [])].join(",");
  const { data: docs, error: docsError } = await supabase
    .from("contracts")
    .select("booking_id, series_id, signer_role, signed, voided_at")
    .is("voided_at", null)
    .or(filter);
  if (docsError) throw docsError;

  const incomplete: { booking: AlertBooking; label: string }[] = [];
  for (const b of due) {
    const mine = (docs ?? []).filter((d) => d.booking_id === b.id || (b.series_id !== null && d.series_id === b.series_id));
    const p = releaseProgress(mine, { couples: !!oneRel(b.appointment_types)?.couples });
    if (!p.complete) incomplete.push({ booking: b, label: progressLabel(p) });
  }
  if (incomplete.length === 0) return { alerted: 0 };

  const stamp = new Date().toISOString();
  const { data: claimed, error: claimError } = await supabase
    .from("bookings")
    .update({ release_alert_sent_at: stamp })
    .in("id", incomplete.map((x) => x.booking.id))
    .is("release_alert_sent_at", null)
    .select("id");
  if (claimError) throw claimError;
  const claimedIds = new Set((claimed ?? []).map((r) => r.id as string));
  const toSend = incomplete.filter((x) => claimedIds.has(x.booking.id));
  if (toSend.length === 0) return { alerted: 0 };

  const subject =
    toSend.length === 1
      ? `Unsigned release: ${toSend[0].booking.client_name}'s session is within 24 hours`
      : `${toSend.length} sessions within 24 hours have unsigned releases`;
  const result = await sendOwnerNote({
    subject,
    lines: [
      "These sessions start within 24 hours, and not everyone has signed their release yet:",
      ...toSend.map(
        (x) =>
          `${x.booking.client_name} · ${oneRel(x.booking.appointment_types)?.name ?? "Session"} · ${formatBusinessDateTime(x.booking.start_time)} · ${x.label} — ${SITE_URL}/admin/bookings/${x.booking.id}`,
      ),
      "Don't shoot anything that isn't covered by a signed release from everyone in the session.",
    ],
    link: { label: "Open Today", url: `${SITE_URL}/admin` },
  });
  const record = () =>
    recordEmail({ kind: "release_alert_owner", to: null, subject, ok: result.ok, error: result.ok ? null : result.error });
  if (toSend.length === 1) await withEmailRefs({ bookingId: toSend[0].booking.id }, record);
  else await record();
  if (!result.ok) {
    await supabase
      .from("bookings")
      .update({ release_alert_sent_at: null })
      .in("id", toSend.map((x) => x.booking.id))
      .eq("release_alert_sent_at", stamp);
    throw new Error(`Release alert email failed: ${result.error}`);
  }
  return { alerted: toSend.length };
}
