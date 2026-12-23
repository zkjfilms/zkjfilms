import { AsyncLocalStorage } from "node:async_hooks";
import { getSupabaseClient } from "@/lib/supabase";

// Which booking / gallery / invoice / contract an email is about. Callers
// wrap a send in withEmailRefs(...) and lib/email.ts records the outcome
// against these ids, so the email senders' signatures stay unchanged.
export type EmailRefs = {
  bookingId?: string | null;
  galleryId?: string | null;
  invoiceId?: string | null;
  contractId?: string | null;
};

const refsStore = new AsyncLocalStorage<EmailRefs>();

export function withEmailRefs<T>(refs: EmailRefs, fn: () => Promise<T>): Promise<T> {
  // Nested calls keep the outer ids unless they override them.
  const outer = refsStore.getStore() ?? {};
  return refsStore.run({ ...outer, ...refs }, fn);
}

export function currentEmailRefs(): EmailRefs {
  return refsStore.getStore() ?? {};
}

// Best-effort: a logging failure must never fail or block a send.
export async function recordEmail(entry: {
  kind: string;
  to: string | null;
  subject: string;
  ok: boolean;
  error?: string | null;
}): Promise<void> {
  const refs = currentEmailRefs();
  try {
    const { error } = await getSupabaseClient().from("email_log").insert({
      booking_id: refs.bookingId ?? null,
      gallery_id: refs.galleryId ?? null,
      invoice_id: refs.invoiceId ?? null,
      contract_id: refs.contractId ?? null,
      kind: entry.kind,
      to_email: entry.to,
      subject: entry.subject.slice(0, 300),
      status: entry.ok ? "sent" : "failed",
      error: entry.ok ? null : (entry.error ?? "Unknown error.").slice(0, 500),
    });
    if (error) console.error("Email log insert failed:", error);
  } catch (err) {
    console.error("Email log insert failed:", err);
  }
}

// Readable names for the admin history panels.
export const EMAIL_KIND_LABELS: Record<string, string> = {
  signing_link: "Agreement signing link",
  booking_confirmed: "Booking confirmation",
  booking_rescheduled: "Reschedule confirmation",
  gallery_ready: "Gallery ready",
  gallery_credentials_copy: "Your copy of gallery credentials",
  gallery_expiring: "Gallery expiring soon",
  session_reminder: "Session reminder",
  invoice: "Invoice",
  invoice_sent_notice: "Invoice sent (your copy)",
  direct_invoice: "Invoice",
  invoice_bookings_confirmed: "Invoice paid — sessions confirmed",
  invoice_booking_conflict: "Invoice paid — time conflict",
  contact_inquiry: "Contact form inquiry",
  admin_bookings_confirmed: "Booking confirmation",
  booking_canceled: "Cancellation confirmation",
  document_signing: "Document signing link",
  document_signing_reminder: "Document signing reminder",
  release_alert_owner: "Unsigned releases alert (your copy)",
  document_signed: "Signed document copy",
  document_signed_owner: "Signed document (your copy)",
  invoice_receipt: "Payment receipt",
  invoice_reminder: "Invoice reminder",
};

export function emailKindLabel(kind: string): string {
  return EMAIL_KIND_LABELS[kind] ?? kind.replaceAll("_", " ");
}
