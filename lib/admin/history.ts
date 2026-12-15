import { getSupabaseClient } from "@/lib/supabase";
import { emailKindLabel } from "@/lib/emailLog";

export type HistoryItem = {
  id: string;
  at: string;
  type: "activity" | "email";
  actor: "client" | "admin" | "system";
  text: string;
  failed: boolean;
  error: string | null;
};

type ActivityRow = { id: string; created_at: string; actor: HistoryItem["actor"]; summary: string };
type EmailRow = {
  id: string;
  created_at: string;
  kind: string;
  to_email: string | null;
  status: "sent" | "failed";
  error: string | null;
};

// Activity entries and emails for one booking / gallery / invoice, newest first.
export function mergeHistory(activity: ActivityRow[], emails: EmailRow[]): HistoryItem[] {
  const items: HistoryItem[] = [
    ...activity.map((a) => ({
      id: `a-${a.id}`,
      at: a.created_at,
      type: "activity" as const,
      actor: a.actor,
      text: a.summary,
      failed: false,
      error: null,
    })),
    ...emails.map((e) => ({
      id: `e-${e.id}`,
      at: e.created_at,
      type: "email" as const,
      actor: "system" as const,
      text: `${e.status === "failed" ? "Email FAILED" : "Email sent"}: ${emailKindLabel(e.kind)}${e.to_email ? ` → ${e.to_email}` : ""}`,
      failed: e.status === "failed",
      error: e.error,
    })),
  ];
  return items.sort((a, b) => b.at.localeCompare(a.at));
}

export async function loadHistory(ref: { bookingId?: string; galleryId?: string; invoiceId?: string }): Promise<HistoryItem[]> {
  const column = ref.bookingId ? "booking_id" : ref.galleryId ? "gallery_id" : "invoice_id";
  const value = ref.bookingId ?? ref.galleryId ?? ref.invoiceId;
  if (!value) return [];
  const supabase = getSupabaseClient();
  const [activity, emails] = await Promise.all([
    supabase.from("activity_log").select("id, created_at, actor, summary").eq(column, value).order("created_at", { ascending: false }).limit(100),
    supabase.from("email_log").select("id, created_at, kind, to_email, status, error").eq(column, value).order("created_at", { ascending: false }).limit(100),
  ]);
  if (activity.error) console.error("History: activity load failed:", activity.error);
  if (emails.error) console.error("History: email log load failed:", emails.error);
  return mergeHistory((activity.data ?? []) as ActivityRow[], (emails.data ?? []) as EmailRow[]);
}

// Most recent email of a kind for a ref (e.g. the latest session reminder).
export async function latestEmail(
  ref: { bookingId?: string; galleryId?: string },
  kind: string,
): Promise<{ created_at: string; status: "sent" | "failed" } | null> {
  const column = ref.bookingId ? "booking_id" : "gallery_id";
  const value = ref.bookingId ?? ref.galleryId;
  if (!value) return null;
  const { data } = await getSupabaseClient()
    .from("email_log")
    .select("created_at, status")
    .eq(column, value)
    .eq("kind", kind)
    .order("created_at", { ascending: false })
    .limit(1);
  return (data?.[0] as { created_at: string; status: "sent" | "failed" } | undefined) ?? null;
}
