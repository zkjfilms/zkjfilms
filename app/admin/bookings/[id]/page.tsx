import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSupabaseClient } from "@/lib/supabase";
import { SITE_URL } from "@/lib/seo";
import { coveringInvoice, INVOICE_COVERAGE_SELECT, paymentStatus } from "@/lib/adminBooking";
import { snapshotSchema, summarizeAnswers, type DocumentAnswers } from "@/lib/documents/schema";
import { agreedByAll, progressLabel, releaseProgress, type AgreementGroup } from "@/lib/releaseProgress";
import { EMPTY_PAYMENT_SETTINGS, paymentSetupOf } from "@/lib/paymentSettings";
import { getPaymentSettings } from "@/lib/paymentSettingsStore";
import BookingDetail from "./BookingDetail";
import DocumentPanel, { type PanelDocument } from "./DocumentPanel";
import { requireAdmin } from "@/lib/adminAccess";
import { loadHistory, latestEmail } from "@/lib/admin/history";
import { formatBusinessDateTime, formatCents } from "@/lib/format";
import HistoryPanel from "../../HistoryPanel";
import ActionButton from "../../ActionButton";

// robots noindex is inherited from app/admin/layout.tsx.
export function generateMetadata(): Metadata {
  return { title: "Admin — Booking" };
}

// Date.now() stays in a plain helper, not the component body (purity rule).
function nowMs(): number {
  return Date.now();
}

export default async function AdminBookingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  // The admin layout swaps in the login gate, but Next still renders this
  // page into the RSC payload — so every page must check access itself.
  if (!(await requireAdmin())) return null;
  const { id } = await params;
  const supabase = getSupabaseClient();

  const { data: row, error } = await supabase
    .from("bookings")
    .select(
      `*, appointment_types(id, name, duration_minutes, price_cents, booking_document, couples), ${INVOICE_COVERAGE_SELECT}`,
    )
    .eq("id", id)
    .maybeSingle();
  if (error) console.error("Supabase booking load failed:", error);
  if (!row) notFound();
  let paymentSettings = EMPTY_PAYMENT_SETTINGS;
  try {
    paymentSettings = await getPaymentSettings(supabase);
  } catch (err) {
    console.error("payment settings load failed:", err);
  }

  const docFilter = row.series_id
    ? `booking_id.eq.${id},series_id.eq.${row.series_id}`
    : `booking_id.eq.${id}`;
  const [siblingsRes, typesRes, docsRes, galleriesRes] = await Promise.all([
    row.series_id
      ? supabase
          .from("bookings")
          .select("id, start_time, end_time, status")
          .eq("series_id", row.series_id)
          .order("start_time", { ascending: true })
      : Promise.resolve({ data: [], error: null }),
    supabase
      .from("appointment_types")
      .select("id, name, duration_minutes, price_cents, active")
      .order("name"),
    supabase
      .from("contracts")
      .select(
        "id, signer_role, client_name, client_email, signed, signed_at, voided_at, email_sent_at, created_at, form_schema, form_data",
      )
      .or(docFilter)
      .order("created_at", { ascending: true }),
    supabase
      .from("galleries")
      .select("slug, title, archived_at")
      .eq("booking_id", row.id)
      .order("created_at", { ascending: true }),
  ]);
  if (galleriesRes.error) console.error("Supabase booking galleries failed:", galleriesRes.error);
  if (docsRes.error) console.error("Supabase documents load failed:", docsRes.error);
  if (siblingsRes.error) console.error("Supabase series load failed:", siblingsRes.error);
  if (typesRes.error) console.error("Supabase appointment types failed:", typesRes.error);

  const { appointment_types: type, invoice, linked_invoices, ...booking } = row;
  type InvoiceRow = {
    booking_id: string | null;
    status: string;
    hosted_invoice_url: string | null;
    created_at: string;
  };
  // Invoices linked to this booking (history list); coverage additionally
  // counts the invoice recorded on the booking itself (a series invoice is
  // linked only to its first booking but recorded on every session).
  const invoiceList = (linked_invoices ?? []) as InvoiceRow[];
  const covering = coveringInvoice(booking, invoice as InvoiceRow | null, invoiceList);

  // Only what the panel needs: the consent summary is computed here so the
  // signature image and date of birth never reach the client.
  const documents: PanelDocument[] = (docsRes.data ?? []).map((d) => {
    const schema = snapshotSchema(d);
    const answers = (d.form_data as { answers?: DocumentAnswers } | null)?.answers;
    return {
      id: d.id,
      signerRole: d.signer_role === "partner" ? "partner" : "primary",
      clientName: d.client_name,
      clientEmail: d.client_email,
      signed: d.signed,
      signedAt: d.signed_at,
      voidedAt: d.voided_at,
      emailSentAt: d.email_sent_at,
      createdAt: d.created_at,
      summary: d.signed && schema && answers ? summarizeAnswers(schema, answers) : null,
    };
  });
  const typeHasDocument = Boolean(type?.booking_document);
  const couples = typeHasDocument && Boolean(type?.couples);

  // Signing progress across everyone, and — once two or more people have
  // signed — what all of them agreed to.
  const liveDocs = (docsRes.data ?? []).filter((d) => !d.voided_at);
  const hasPartners = liveDocs.some((d) => d.signer_role === "partner");
  const progress =
    typeHasDocument && (couples || hasPartners)
      ? releaseProgress(liveDocs, { couples })
      : null;
  const signedWithAnswers = liveDocs
    .filter((d) => d.signed)
    .map((d) => ({ d, schema: snapshotSchema(d), answers: (d.form_data as { answers?: DocumentAnswers } | null)?.answers }))
    .filter((x) => x.schema && x.answers);
  const agreement: AgreementGroup[] | null =
    signedWithAnswers.length >= 2
      ? agreedByAll(
          signedWithAnswers[0].schema!,
          signedWithAnswers.map((x) => ({ name: x.d.client_name as string, answers: x.answers! })),
        )
      : null;

  const [history, lastReminder] = await Promise.all([
    loadHistory({ bookingId: booking.id }),
    latestEmail({ bookingId: booking.id }, "session_reminder"),
  ]);
  const upcoming = booking.status === "confirmed" && new Date(booking.start_time).getTime() > nowMs();
  const reminderDue = new Date(new Date(booking.start_time).getTime() - 2 * 24 * 60 * 60 * 1000);
  // reminder_sent_at is cleared when the time changes, so it (not the log)
  // says whether this session's reminder has gone out.
  const reminderFailed = !booking.reminder_sent_at && lastReminder?.status === "failed";
  const reminderStatus = booking.reminder_sent_at
    ? `Sent ${formatBusinessDateTime(booking.reminder_sent_at)}`
    : reminderFailed
      ? `Last attempt FAILED ${formatBusinessDateTime(lastReminder!.created_at)} — it retries on the next run`
      : !booking.client_email
        ? "Won't send — no client email"
        : reminderDue.getTime() <= nowMs()
          ? "Due — goes out on the next reminder run"
          : `Scheduled for about ${formatBusinessDateTime(reminderDue.toISOString())}`;
  const refundLine =
    booking.status === "canceled"
      ? [
          booking.canceled_by ? `Canceled by ${booking.canceled_by === "client" ? "the client" : "you"}` : "Canceled",
          booking.canceled_at ? formatBusinessDateTime(booking.canceled_at) : null,
          booking.refund_status === "failed"
            ? "refund FAILED — issue it in Stripe"
            : booking.refund_status === "no_refund"
              ? "no refund"
              : booking.refund_amount_cents
                ? `refunded ${formatCents(booking.refund_amount_cents)}${
                    booking.refund_fee_cents ? ` (${formatCents(booking.refund_fee_cents)} card fee kept)` : ""
                  }`
                : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : null;

  return (
    <div className="mx-auto w-full max-w-3xl px-6 py-16 sm:px-10">
      <BookingDetail
        booking={booking}
        typeName={type?.name ?? "Unknown type"}
        typePriceCents={type?.price_cents ?? null}
        types={typesRes.data ?? []}
        siblings={siblingsRes.data ?? []}
        invoices={invoiceList}
        payment={paymentStatus(booking, covering)}
        paidByInvoice={covering?.invoice.status === "paid"}
        paymentSetup={paymentSetupOf(paymentSettings)}
        manageUrl={`${SITE_URL}/manage/${booking.booking_token}`}
        stripeUrl={
          booking.payment_intent_id
            ? `https://dashboard.stripe.com/payments/${booking.payment_intent_id}`
            : null
        }
        documentPanel={
          typeHasDocument || documents.length > 0 ? (
            <DocumentPanel
              bookingId={booking.id}
              documents={documents}
              typeHasDocument={typeHasDocument}
              bookingActive={booking.status === "confirmed"}
              signBaseUrl={SITE_URL}
              hasEmail={Boolean(booking.client_email)}
              couples={couples}
              progress={progress ? { label: progressLabel(progress), complete: progress.complete } : null}
              agreement={agreement}
              partnerPrefill={{ name: booking.partner_name ?? "", email: booking.partner_email ?? "" }}
            />
          ) : null
        }
      />

      {refundLine && (
        <section className="mt-12 border-t border-border pt-8">
          <p className="text-xs uppercase tracking-[0.2em] text-muted">Cancellation</p>
          <p className={`mt-3 text-sm ${booking.refund_status === "failed" ? "text-red-700" : "text-foreground"}`}>{refundLine}</p>
        </section>
      )}

      {upcoming && (
        <section className="mt-12 border-t border-border pt-8">
          <p className="text-xs uppercase tracking-[0.2em] text-muted">Session reminder</p>
          <p className={`mt-3 text-sm ${reminderFailed ? "text-red-700" : "text-foreground"}`}>{reminderStatus}</p>
          {booking.client_email && (
            <div className="mt-2">
              <ActionButton
                endpoint={`/api/admin/bookings/${booking.id}/remind`}
                label={booking.reminder_sent_at ? "Send it again now" : "Send reminder now"}
                confirmText={`Email the session reminder to ${booking.client_email} now?`}
              />
            </div>
          )}
        </section>
      )}

      <section className="mt-12 border-t border-border pt-8">
        <p className="text-xs uppercase tracking-[0.2em] text-muted">Gallery</p>
        <ul className="mt-3 space-y-2 text-sm">
          {(galleriesRes.data ?? []).map((g) => (
            <li key={g.slug}>
              <Link
                href={`/admin/galleries/${g.slug}`}
                className="text-foreground underline-offset-4 hover:underline"
              >
                {g.title}
              </Link>
              {g.archived_at && <span className="ml-2 text-xs text-muted">(archived)</span>}
            </li>
          ))}
        </ul>
        <Link
          href={`/admin/galleries/new?booking=${booking.id}`}
          className="mt-3 inline-block text-xs uppercase tracking-[0.15em] text-accent underline underline-offset-4"
        >
          {(galleriesRes.data ?? []).length > 0 ? "Create another gallery" : "Create gallery for this booking"}
        </Link>
        <Link
          href={`/admin/contracts/new?booking=${booking.id}`}
          className="ml-6 mt-3 inline-block text-xs uppercase tracking-[0.15em] text-accent underline underline-offset-4"
        >
          New contract for this booking
        </Link>
      </section>

      <HistoryPanel items={history} />
    </div>
  );
}
