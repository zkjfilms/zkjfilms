import { Resend } from "resend";
import { BUSINESS, SITE_URL, STUDIO_ADDRESS } from "@/lib/seo";
import { formatTimeRange, formatCents, formatBusinessDate, formatDateOnly } from "@/lib/format";
import { escapeHtml, renderEmail, type EmailContent } from "@/lib/emailLayout";
import { documentPdfFilename } from "@/lib/documents/filename";
import { buildIcs, bookingEventUid, type CalendarEvent } from "@/lib/ics";
import { oneRel } from "@/lib/relations";
import { recordEmail } from "@/lib/emailLog";


const FROM_ADDRESS = `${BUSINESS.name} <${BUSINESS.email}>`;

// Every client-facing email below renders through lib/emailLayout.ts's
// branded layout; booking confirmations and reschedules also attach an
// .ics invite (lib/ics.ts). Admin-only notifications further down stay
// plain text-ish on purpose.

type Attachment = { filename: string; content: string | Uint8Array; contentType: string };

export const NO_EMAIL_ON_FILE = "No email on file.";

async function sendClientEmail(params: {
  // Email log category (lib/emailLog.ts); the outcome is recorded either way.
  kind: string;
  // Admin-booked clients may have no email; every send no-ops cleanly then.
  to: string | null;
  subject: string;
  content: EmailContent;
  attachments?: Attachment[];
}): Promise<{ ok: true } | { ok: false; error: string }> {
  // No address on file is a normal state, not a failed send: not logged.
  if (!params.to) return { ok: false, error: NO_EMAIL_ON_FILE };
  const result = await deliverClientEmail(params);
  await recordEmail({
    kind: params.kind,
    to: params.to,
    subject: params.subject,
    ok: result.ok,
    error: result.ok ? null : result.error,
  });
  return result;
}

async function deliverClientEmail(params: {
  to: string | null;
  subject: string;
  content: EmailContent;
  attachments?: Attachment[];
}): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!params.to) return { ok: false, error: NO_EMAIL_ON_FILE };
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { ok: false, error: "RESEND_API_KEY is not set." };

  const { html, text } = renderEmail(params.content);
  const resend = new Resend(apiKey);

  try {
    const { error } = await resend.emails.send({
      from: FROM_ADDRESS,
      to: [params.to],
      replyTo: BUSINESS.email,
      subject: params.subject,
      html,
      text,
      attachments: params.attachments?.map((a) => ({
        filename: a.filename,
        content: typeof a.content === "string" ? Buffer.from(a.content, "utf-8") : Buffer.from(a.content),
        contentType: a.contentType,
      })),
    });
    if (error) return { ok: false, error: error.message ?? "Resend error." };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Unknown error." };
  }
}

// "zach johnson" -> "Zach" — greet by first name, capitalized, however the
// name was typed into a form.
function firstName(fullName: string): string {
  const first = fullName.trim().split(/\s+/)[0] ?? "";
  return first ? first[0].toUpperCase() + first.slice(1) : "there";
}

function calendarAttachment(events: CalendarEvent[]): Attachment {
  return { filename: "session.ics", content: buildIcs(events), contentType: "text/calendar; charset=utf-8; method=PUBLISH" };
}

// Contract signing link. Sent from the admin send/resend action
// (app/api/admin/contracts/[id]/send-email/route.ts) — its only caller
// since the old booking_slots flow was retired.
export async function sendSigningLinkEmail(contract: {
  id: string;
  client_name: string;
  client_email: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  return sendClientEmail({
    kind: "signing_link",
    to: contract.client_email,
    subject: "Please review and sign your session agreement",
    content: {
      preheader: "Your session agreement is ready to review and sign.",
      eyebrow: "Session agreement",
      heading: "Your agreement is ready",
      greeting: `Hi ${firstName(contract.client_name)},`,
      intro: [
        "Thank you for booking with me. Before your session, please take a moment to review and sign your session agreement — it only takes a minute and keeps everything clear for both of us.",
      ],
      button: { label: "Review & sign", url: `${SITE_URL}/sign/${contract.id}` },
      outro: ["If you have any questions about the agreement, simply reply to this email."],
    },
  });
}

// --- Self-hosted `bookings` system (see lib/bookingsWebhook.ts and
// app/api/bookings/route.ts) ---------------------------------------------
//
// `when` in every template below comes from formatTimeRange, which renders
// in BUSINESS_TIME_ZONE with the timezone abbreviation appended — these run
// on Vercel, whose runtime timezone is UTC.

export type BookingForEmail = {
  client_name: string;
  client_email: string | null;
  start_time: string;
  end_time: string;
  booking_token: string;
  appointment_types: { name: string } | { name: string }[] | null;
};

function appointmentTypeName(booking: BookingForEmail): string {
  return oneRel(booking.appointment_types)?.name ?? "Your session";
}

function manageUrlFor(booking: { booking_token: string }): string {
  return `${SITE_URL}/manage/${booking.booking_token}`;
}

function bookingCalendarEvent(booking: BookingForEmail, location: string): CalendarEvent {
  return {
    uid: bookingEventUid(booking.booking_token),
    startIso: booking.start_time,
    endIso: booking.end_time,
    title: `${appointmentTypeName(booking)} with ${BUSINESS.name}`,
    location,
    description: `Need to reschedule or cancel? ${manageUrlFor(booking)}`,
    url: manageUrlFor(booking),
  };
}

// Website bookings don't carry a location of their own — they're at the
// studio. (Invoice bookings can override it; see sendInvoiceBookingsConfirmedEmail.)
function bookingConfirmedEmail(
  booking: BookingForEmail,
  details: { label: string; value: string }[],
): Promise<{ ok: true } | { ok: false; error: string }> {
  const typeName = appointmentTypeName(booking);
  return sendClientEmail({
    kind: "booking_confirmed",
    to: booking.client_email,
    subject: `You're booked: ${typeName}`,
    content: {
      preheader: `${typeName} — ${formatTimeRange(booking.start_time, booking.end_time)}`,
      eyebrow: "Booking confirmed",
      heading: "You're all set",
      greeting: `Hi ${firstName(booking.client_name)},`,
      intro: [
        "Thank you for booking with me — your session is confirmed. A calendar invitation is attached so you can add it to your calendar.",
      ],
      sessions: [
        {
          title: typeName,
          when: formatTimeRange(booking.start_time, booking.end_time),
          location: STUDIO_ADDRESS,
          manageUrl: manageUrlFor(booking),
        },
      ],
      details,
      outro: ["If anything comes up or you have questions before your session, simply reply to this email."],
    },
    attachments: [calendarAttachment([bookingCalendarEvent(booking, STUDIO_ADDRESS)])],
  });
}

// Sent directly from app/api/bookings/route.ts when a free appointment
// type is booked (no payment required, so the booking is confirmed
// immediately — no Stripe webhook round trip).
export async function sendFreeBookingConfirmedEmail(
  booking: BookingForEmail,
): Promise<{ ok: true } | { ok: false; error: string }> {
  return bookingConfirmedEmail(booking, []);
}

// Sent from the Stripe webhook (lib/bookingsWebhook.ts) once a paid
// appointment type's checkout session completes and the booking flips
// from 'pending' to 'confirmed'. Also called directly from
// app/api/bookings/route.ts when a discount code fully covers the price —
// there's no Stripe session in that case, and the row is inserted as
// 'confirmed' outright rather than flipped from 'pending'.
export async function sendBookingPaymentConfirmedEmail(
  booking: BookingForEmail & {
    amount_paid_cents: number | null;
    discount_code: string | null;
    discount_cents: number | null;
  },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const details: { label: string; value: string }[] = [];
  if (booking.amount_paid_cents) details.push({ label: "Amount paid", value: formatCents(booking.amount_paid_cents) });
  if (booking.discount_code && booking.discount_cents) {
    details.push({ label: "Discount", value: `${booking.discount_code} (−${formatCents(booking.discount_cents)})` });
  }
  return bookingConfirmedEmail(booking, details);
}

// Sent from app/api/manage/[token]/reschedule/route.ts once the
// reschedule_booking RPC swaps the client onto their new slot. The
// attached invite shares the original's UID, so it moves the event the
// client already added rather than adding a second one.
export async function sendBookingRescheduledEmail(
  booking: BookingForEmail,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const typeName = appointmentTypeName(booking);
  const when = formatTimeRange(booking.start_time, booking.end_time);
  return sendClientEmail({
    kind: "booking_rescheduled",
    to: booking.client_email,
    subject: `Your session has been rescheduled: ${typeName}`,
    content: {
      preheader: `New time: ${when}`,
      eyebrow: "Updated booking",
      heading: "Your session has been rescheduled",
      greeting: `Hi ${firstName(booking.client_name)},`,
      intro: ["Your session has been moved to the new time below. An updated calendar invitation is attached."],
      sessions: [{ title: typeName, when, location: STUDIO_ADDRESS, manageUrl: manageUrlFor(booking) }],
      outro: ["If you need to make another change, use the link above or simply reply to this email."],
    },
    attachments: [calendarAttachment([bookingCalendarEvent(booking, STUDIO_ADDRESS)])],
  });
}

// Sent from the admin "Notify client" action
// (app/api/admin/galleries/[slug]/send-ready-email/route.ts) once a
// fresh gallery password/PIN have already been generated and persisted.
// The caller fills the template before calling this — same division of
// responsibility as sendSigningLinkEmail, which doesn't know about
// template tokens either. bodyText is the admin's plain-text template
// (/admin/templates), dropped into the branded layout as-is — it carries
// its own greeting and sign-off, so no signature block is added.
export async function sendGalleryReadyEmail(params: {
  clientEmail: string;
  galleryTitle: string;
  bodyText: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  return sendClientEmail({
    kind: "gallery_ready",
    to: params.clientEmail,
    subject: `${params.galleryTitle} is ready to view`,
    content: {
      preheader: `${params.galleryTitle} is ready to view.`,
      eyebrow: "Your gallery",
      heading: `${params.galleryTitle} is ready`,
      bodyText: params.bodyText,
      signOff: false,
    },
  });
}

// The owner's private record of a gallery's credentials, sent right after
// the gallery-ready email. Galleries store only hashes, so this email (and
// the one-time screen in the admin) is the only place the plaintext lives.
export async function sendGalleryCredentialsCopyToOwner(params: {
  clientName: string;
  clientEmail: string;
  galleryTitle: string;
  galleryUrl: string;
  password: string;
  pin: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  return sendClientEmail({
    kind: "gallery_credentials_copy",
    to: BUSINESS.email,
    subject: `Gallery credentials — ${params.galleryTitle} (${params.clientName})`,
    content: {
      preheader: `Your copy of the credentials sent to ${params.clientName}.`,
      eyebrow: "Your copy",
      heading: params.galleryTitle,
      intro: [
        `Sent to ${params.clientName} (${params.clientEmail}).`,
        `Password: ${params.password}`,
        `PIN: ${params.pin}`,
        "Sending again from the admin creates new credentials and these stop working.",
      ],
      button: { label: "Open gallery", url: params.galleryUrl },
      signOff: false,
    },
  });
}

// Sent by the send-session-reminders cron about a week before a delivered
// gallery expires (lib/galleryExpiryReminders.ts). No password here: the
// client already has it from the gallery-ready email.
export async function sendGalleryExpiringEmail(params: {
  clientEmail: string;
  clientName: string;
  galleryTitle: string;
  galleryUrl: string;
  expiresAt: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const until = formatBusinessDate(params.expiresAt);
  return sendClientEmail({
    kind: "gallery_expiring",
    to: params.clientEmail,
    subject: `${params.galleryTitle} is available until ${until}`,
    content: {
      preheader: `Download your photos before ${until}.`,
      eyebrow: "Your gallery",
      heading: "Your gallery expires soon",
      greeting: `Hi ${firstName(params.clientName)},`,
      intro: [
        `Just a heads-up: ${params.galleryTitle} will be available until ${until}. After that the link stops working.`,
        "If you haven't already, download your favorites before then. Your password and PIN are in the email you got when the gallery was ready.",
      ],
      button: { label: "Open your gallery", url: params.galleryUrl },
      outro: ["Need more time or lost your password? Just reply to this email."],
    },
  });
}

// Sent by the send-session-reminders cron
// (app/api/cron/send-session-reminders/route.ts) 2 days before a
// confirmed booking. Same shape as sendGalleryReadyEmail: the caller
// fills the admin's plain-text template, dropped into the branded layout
// with no extra sign-off.
export async function sendSessionReminderEmail(params: {
  clientEmail: string;
  sessionType: string;
  bodyText: string;
  // Set when the booking still has an unsigned document (model release).
  documentUrl?: string | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  return sendClientEmail({
    kind: "session_reminder",
    to: params.clientEmail,
    subject: "Your session is coming up",
    content: {
      preheader: `A quick reminder about your ${params.sessionType} session.`,
      eyebrow: "Session reminder",
      heading: "Your session is coming up",
      bodyText: params.bodyText,
      signOff: false,
      ...(params.documentUrl
        ? {
            outro: ["Your model release isn't signed yet — please sign it before your session."],
            button: { label: "Review & sign", url: params.documentUrl },
          }
        : {}),
    },
  });
}

export type InvoiceEmailDetails = {
  invoiceNumber: string | null;
  items: { description: string; amountCents: number }[];
  totalCents: number;
  dueDate: string | null; // ISO
  location: string | null; // set when the invoice books sessions
};

// Sent from the admin invoice create/resend actions
// (app/api/admin/invoices/route.ts, app/api/admin/invoices/[id]/resend/route.ts)
// once Stripe has finalized the invoice and generated its hosted payment
// page. We send our own branded email rather than Stripe's default invoice
// notification — Stripe still handles the actual payment page, PDF, and its
// own automatic payment-reminder emails for unpaid invoices as the due date
// approaches; this only replaces the first notification.
export async function sendInvoiceEmail(params: {
  clientName: string;
  clientEmail: string;
  hostedInvoiceUrl: string;
  details: InvoiceEmailDetails;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const { invoiceNumber, items, totalCents, dueDate, location } = params.details;
  const total = formatCents(totalCents);
  const details: { label: string; value: string }[] = [];
  if (invoiceNumber) details.push({ label: "Invoice", value: invoiceNumber });
  if (dueDate) details.push({ label: "Due", value: formatBusinessDate(dueDate) });
  if (location) details.push({ label: "Location", value: location });

  return sendClientEmail({
    kind: "invoice",
    to: params.clientEmail,
    subject: `Invoice from ${BUSINESS.name}${invoiceNumber ? ` (${invoiceNumber})` : ""} — ${total}`,
    content: {
      preheader: `Your invoice for ${total}${dueDate ? `, due ${formatBusinessDate(dueDate)}` : ""}.`,
      eyebrow: "Invoice",
      heading: "Your invoice is ready",
      greeting: `Hi ${firstName(params.clientName)},`,
      intro: [
        `Thank you for choosing ${BUSINESS.name} Photography. Your invoice is summarized below — you can review the full details and pay securely online.`,
        ...(location
          ? ["Your session dates are reserved for you and will be confirmed as soon as payment is received."]
          : []),
      ],
      items: items.map((item) => ({ description: item.description, amount: formatCents(item.amountCents) })),
      total: { label: "Total due", amount: total },
      details,
      button: { label: "View & pay invoice", url: params.hostedInvoiceUrl },
      outro: [
        location
          ? "Payments are processed securely by Stripe. Once your payment goes through, you'll receive a confirmation with a calendar invitation for each session."
          : "Payments are processed securely by Stripe, and you'll receive a receipt once your payment goes through.",
        "If you have any questions about this invoice, simply reply to this email.",
      ],
    },
  });
}

// Sent to the site owner (BUSINESS.email) alongside the client-facing
// sendInvoiceEmail, from both the initial create and the Resend action
// (app/api/admin/invoices/route.ts, app/api/admin/invoices/[id]/resend/route.ts).
// Gives the owner a standing record of every invoice that actually went out,
// without having to check the admin dashboard.
export async function sendInvoiceSentNotification(params: {
  clientName: string;
  clientEmail: string;
  hostedInvoiceUrl: string;
  clientEmailFailed?: boolean;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { ok: false, error: "RESEND_API_KEY is not set." };

  const resend = new Resend(apiKey);

  // Always fires alongside sendInvoiceEmail, even when that send failed —
  // this is the admin's only signal that a client never got their copy,
  // so it must say so plainly rather than a generic "sent" that would be
  // false in that case.
  const subject = params.clientEmailFailed
    ? `Invoice email FAILED to send to ${params.clientName}`
    : `Invoice sent to ${params.clientName}`;
  const statusLine = params.clientEmailFailed
    ? `The invoice was created, but the email to ${params.clientName} (${params.clientEmail}) failed to send — please deliver the link below manually.`
    : `An invoice was sent to ${params.clientName} (${params.clientEmail}).`;

  try {
    const { error } = await resend.emails.send({
      from: FROM_ADDRESS,
      to: [BUSINESS.email],
      subject,
      text: [statusLine, "", "View it here:", params.hostedInvoiceUrl].join("\n"),
      html: `
        <p>${escapeHtml(statusLine)}</p>
        <p>View it here:</p>
        <p><a href="${params.hostedInvoiceUrl}">${params.hostedInvoiceUrl}</a></p>
      `,
    });
    if (error) return { ok: false, error: error.message ?? "Resend error." };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Unknown error." };
  }
}

// Direct (no-Stripe) invoice email. Lists only email-safe payment details
// (lib/paymentSettings.ts's directMethodEmailLines) — bank routing/account
// numbers live on the invoice page only.
export async function sendDirectInvoiceEmail(params: {
  clientName: string;
  clientEmail: string;
  invoiceUrl: string;
  details: InvoiceEmailDetails;
  methodLines: string[];
  depositCents: number | null;
  paidCents: number;
  balanceCents: number;
  updated: boolean;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const { invoiceNumber, items, totalCents, dueDate, location } = params.details;
  const balance = formatCents(params.balanceCents);
  const details: { label: string; value: string }[] = [];
  if (invoiceNumber) details.push({ label: "Invoice", value: invoiceNumber });
  if (dueDate) details.push({ label: "Due", value: formatBusinessDate(dueDate) });
  if (location) details.push({ label: "Location", value: location });
  if (params.paidCents > 0) details.push({ label: "Paid so far", value: formatCents(params.paidCents) });
  const depositOpen = params.depositCents !== null && params.paidCents < params.depositCents;
  if (depositOpen) details.push({ label: "Deposit to reserve", value: formatCents(params.depositCents! - params.paidCents) });

  return sendClientEmail({
    kind: "direct_invoice",
    to: params.clientEmail,
    subject: `${params.updated ? "Updated invoice" : "Invoice"} from ${BUSINESS.name}${invoiceNumber ? ` (${invoiceNumber})` : ""} — ${formatCents(totalCents)}`,
    content: {
      preheader: `${balance} due${dueDate ? ` by ${formatBusinessDate(dueDate)}` : ""}.`,
      eyebrow: "Invoice",
      heading: params.updated ? "Your invoice was updated" : "Your invoice is ready",
      greeting: `Hi ${firstName(params.clientName)},`,
      intro: [
        `Thank you for choosing ${BUSINESS.name} Photography. Your invoice is summarized below, with the ways you can pay.`,
        ...(location
          ? [depositOpen
              ? "Your session dates will be confirmed as soon as your deposit arrives."
              : "Your session dates will be confirmed as soon as payment arrives."]
          : []),
      ],
      items: items.map((item) => ({ description: item.description, amount: formatCents(item.amountCents) })),
      total: { label: "Balance due", amount: balance },
      details,
      button: { label: "View invoice & payment options", url: params.invoiceUrl },
      outro: [
        "How to pay:",
        ...params.methodLines,
        "We will never email you new bank details. If you get a message saying our account changed, call us before sending money.",
        "Once your payment arrives you'll get a receipt. Questions? Just reply to this email.",
      ],
    },
  });
}

// Sent once from the stripe-invoices webhook (lib/invoicesWebhook.ts) after
// a paid invoice's booked line items have become real bookings — one email
// covering every session, with one .ics invite holding all of them, rather
// than one email per session. Kept separate from bookingConfirmedEmail:
// invoice bookings carry their own location, and the paid amount comes from
// the Stripe invoice rather than the booking row.
export async function sendInvoiceBookingsConfirmedEmail(params: {
  clientName: string;
  clientEmail: string;
  bookings: (BookingForEmail & { typeName: string })[];
  location: string;
  amountPaidCents: number;
  invoiceNumber: string | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const plural = params.bookings.length > 1;
  const details: { label: string; value: string }[] = [
    { label: "Amount paid", value: formatCents(params.amountPaidCents) },
  ];
  if (params.invoiceNumber) details.push({ label: "Invoice", value: params.invoiceNumber });

  const events = params.bookings.map((b) =>
    bookingCalendarEvent({ ...b, appointment_types: { name: b.typeName } }, params.location),
  );

  return sendClientEmail({
    kind: "invoice_bookings_confirmed",
    to: params.clientEmail,
    subject: plural ? "Your sessions are confirmed" : `You're booked: ${params.bookings[0].typeName}`,
    content: {
      preheader: `Payment received — ${plural ? `${params.bookings.length} sessions` : "your session"} confirmed.`,
      eyebrow: "Booking confirmed",
      heading: "You're all set",
      greeting: `Hi ${firstName(params.clientName)},`,
      intro: [
        `Thank you — your payment has been received and your ${plural ? "sessions are" : "session is"} confirmed. A calendar invitation is attached so you can add ${plural ? "everything" : "it"} to your calendar.`,
      ],
      sessions: params.bookings.map((b) => ({
        title: b.typeName,
        when: formatTimeRange(b.start_time, b.end_time),
        location: params.location,
        manageUrl: manageUrlFor(b),
      })),
      details,
      outro: ["If anything comes up or you have questions before your session, simply reply to this email."],
    },
    attachments: [calendarAttachment(events)],
  });
}

// Sent to the site owner (BUSINESS.email) from the stripe-invoices webhook
// (lib/invoicesWebhook.ts) when an invoice with booked line items gets paid
// but one or more deferred bookings can't be created (most often: someone
// else took the slot while the invoice sat unpaid). The invoice stays marked paid —
// resolving the conflict (a new time, a refund) is a manual, out-of-band
// step; this email is the only signal that one's needed.
export async function sendInvoiceBookingConflictEmail(params: {
  clientName: string;
  clientEmail: string;
  hostedInvoiceUrl: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { ok: false, error: "RESEND_API_KEY is not set." };

  const resend = new Resend(apiKey);

  try {
    const { error } = await resend.emails.send({
      from: FROM_ADDRESS,
      to: [BUSINESS.email],
      subject: `Action needed: reschedule ${params.clientName}`,
      text: [
        `${params.clientName} (${params.clientEmail}) paid their invoice, but the time slot it was for is no longer available.`,
        "",
        "The invoice is still marked paid. You'll need to reach out and arrange a new time (or a refund).",
        "",
        "Invoice:",
        params.hostedInvoiceUrl,
      ].join("\n"),
      html: `
        <p>${escapeHtml(params.clientName)} (${escapeHtml(params.clientEmail)}) paid their invoice, but the time slot it was for is no longer available.</p>
        <p>The invoice is still marked paid. You'll need to reach out and arrange a new time (or a refund).</p>
        <p>Invoice:</p>
        <p><a href="${params.hostedInvoiceUrl}">${params.hostedInvoiceUrl}</a></p>
      `,
    });
    if (error) return { ok: false, error: error.message ?? "Resend error." };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Unknown error." };
  }
}

export async function sendContactInquiryEmail(params: {
  name: string;
  email: string;
  sessionType: string;
  message: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { ok: false, error: "RESEND_API_KEY is not set." };

  const resend = new Resend(apiKey);

  try {
    const { error } = await resend.emails.send({
      from: FROM_ADDRESS,
      to: [BUSINESS.email],
      replyTo: params.email,
      subject: `New inquiry from ${params.name}`,
      text: [
        `Name: ${params.name}`,
        `Email: ${params.email}`,
        `Session type: ${params.sessionType}`,
        "",
        "Message:",
        params.message,
      ].join("\n"),
      html: `
        <h2>New contact form submission</h2>
        <p><strong>Name:</strong> ${escapeHtml(params.name)}</p>
        <p><strong>Email:</strong> ${escapeHtml(params.email)}</p>
        <p><strong>Session type:</strong> ${escapeHtml(params.sessionType)}</p>
        <p><strong>Message:</strong></p>
        <p>${escapeHtml(params.message).replace(/\n/g, "<br />")}</p>
      `,
    });
    if (error) return { ok: false, error: error.message ?? "Resend error." };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Unknown error." };
  }
}

// Sent from the admin booking routes when the admin creates bookings
// directly. `details` is passed through (e.g. "Amount paid" for an
// already-paid booking; empty for a free one).
export async function sendAdminBookingsConfirmedEmail(params: {
  clientName: string;
  clientEmail: string;
  bookings: (BookingForEmail & { typeName: string })[];
  details: { label: string; value: string }[];
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const plural = params.bookings.length > 1;
  const events = params.bookings.map((b) =>
    bookingCalendarEvent({ ...b, appointment_types: { name: b.typeName } }, STUDIO_ADDRESS),
  );

  return sendClientEmail({
    kind: "admin_bookings_confirmed",
    to: params.clientEmail,
    subject: plural ? "Your sessions are confirmed" : `You're booked: ${params.bookings[0].typeName}`,
    content: {
      preheader: `${plural ? `${params.bookings.length} sessions` : "Your session"} confirmed.`,
      eyebrow: "Booking confirmed",
      heading: "You're all set",
      greeting: `Hi ${firstName(params.clientName)},`,
      intro: [
        `Your ${plural ? "sessions are" : "session is"} confirmed. A calendar invitation is attached so you can add ${plural ? "everything" : "it"} to your calendar.`,
      ],
      sessions: params.bookings.map((b) => ({
        title: b.typeName,
        when: formatTimeRange(b.start_time, b.end_time),
        location: STUDIO_ADDRESS,
        manageUrl: manageUrlFor(b),
      })),
      details: params.details,
      outro: ["If anything comes up or you have questions before your session, simply reply to this email."],
    },
    attachments: [calendarAttachment(events)],
  });
}

// Sent from the admin cancel route. No calendar attachment: the Google
// Calendar event is removed separately.
export async function sendBookingCanceledEmail(params: {
  booking: BookingForEmail;
  refundedCents: number | null;
  // Set when the refund held back the card processing fee (client self-cancel).
  feeCents?: number | null;
  // What was paid; a refund below it (custom amount) isn't called "full".
  paidCents?: number | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const { booking, refundedCents, feeCents, paidCents } = params;
  const typeName = appointmentTypeName(booking);
  const when = formatTimeRange(booking.start_time, booking.end_time);
  const intro = [`Your ${typeName} session on ${when} has been canceled.`];
  if (refundedCents) {
    intro.push(
      feeCents
        ? `A refund of ${formatCents(refundedCents)} (your payment minus the ${formatCents(feeCents)} card processing fee) has been issued to your original payment method; it can take 5–10 business days to appear.`
        : paidCents && refundedCents < paidCents
          ? `A refund of ${formatCents(refundedCents)} has been issued to your original payment method; it can take 5–10 business days to appear.`
          : `A full refund of ${formatCents(refundedCents)} has been issued to your original payment method; it can take 5–10 business days to appear.`,
    );
  }
  return sendClientEmail({
    kind: "booking_canceled",
    to: booking.client_email,
    subject: `Your session has been canceled: ${typeName}`,
    content: {
      preheader: `${typeName} on ${when} has been canceled.`,
      eyebrow: "Booking canceled",
      heading: "Your session has been canceled",
      greeting: `Hi ${firstName(booking.client_name)},`,
      intro,
      outro: [`Want to find a new time? You can book again at ${SITE_URL}/book, or simply reply to this email.`],
    },
  });
}

// --- Fillable documents (model release e-sign; lib/documents/delivery.ts) ---

// Sent when a booking with a document type is confirmed, and from the admin
// resend action. Partners get a variant naming the primary client.
export async function sendDocumentSigningEmail(params: {
  to: string | null;
  signerName: string;
  title: string;
  url: string;
  sessionWhen: string | null; // null: sent before anything was booked
  role: "primary" | "partner";
  primaryName?: string | null;
  // A reminder before the session (couples: each copy is reminded on its own).
  reminder?: boolean;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const partner = params.role === "partner";
  const inquiry = !params.sessionWhen && !partner;
  if (params.reminder && params.sessionWhen) {
    return sendClientEmail({
      kind: "document_signing_reminder",
      to: params.to,
      subject: "Reminder: please sign your model release before your session",
      content: {
        preheader: `Your ${params.title.toLowerCase()} still needs your signature.`,
        eyebrow: params.title,
        heading: "Your release still needs signing",
        greeting: `Hi ${firstName(params.signerName)},`,
        intro: [
          `Your session${partner && params.primaryName ? ` with ${params.primaryName}` : ""} is coming up on ${params.sessionWhen}. Your ${params.title.toLowerCase()} hasn't been signed yet.`,
          partner
            ? "Each person signs their own copy, and both need to be signed before the session. It only takes a minute."
            : "It only takes a minute.",
        ],
        button: { label: "Review & sign", url: params.url },
        outro: ["If you have any questions, simply reply to this email."],
      },
    });
  }
  const subject = partner
    ? `Please sign your model release for ${params.primaryName || "your partner"}'s session`
    : inquiry
      ? "My model release — have a look before we book"
      : "Please sign your model release before your session";
  return sendClientEmail({
    kind: "document_signing",
    to: params.to,
    subject,
    content: {
      preheader: `Your ${params.title.toLowerCase()} is ready to review and sign.`,
      eyebrow: params.title,
      heading: inquiry ? "Here's my model release" : "Your release is ready to sign",
      greeting: `Hi ${firstName(params.signerName)},`,
      intro: inquiry
        ? [
            "Thanks for reaching out. Here's my model release so you know exactly what to expect before we book.",
            "You can choose what you're comfortable with and sign whenever you're ready. If you book, it carries over to your session automatically.",
          ]
        : [
            partner
              ? `You're joining a session${params.sessionWhen ? ` on ${params.sessionWhen}` : ""}. Before the session, please take a moment to review and sign your ${params.title.toLowerCase()} — it only takes a minute.`
              : `Before your session on ${params.sessionWhen}, please take a moment to review and sign your ${params.title.toLowerCase()} — it only takes a minute.`,
          ],
      button: { label: "Review & sign", url: params.url },
      outro: ["If you have any questions, simply reply to this email."],
    },
  });
}

// Sent after a document is signed: the client gets their copy, the owner
// gets a notification with the answers summarized. Both carry the PDF.
export async function sendDocumentSignedEmails(params: {
  clientEmail: string | null;
  signerName: string;
  title: string;
  role: "primary" | "partner";
  primaryName?: string | null;
  sessionDate: string; // YYYY-MM-DD, business-local
  hasSession?: boolean; // false: signed before anything was booked
  summary: { groupLabel: string; selected: string[] }[];
  pdf: Uint8Array;
}): Promise<{ client: { ok: true } | { ok: false; error: string }; owner: { ok: true } | { ok: false; error: string } }> {
  const attachments: Attachment[] = [
    {
      filename: documentPdfFilename(params.signerName, params.sessionDate),
      content: params.pdf,
      contentType: "application/pdf",
    },
  ];
  const client = await sendClientEmail({
    kind: "document_signed",
    to: params.clientEmail,
    subject: "Your signed model release",
    content: {
      preheader: "A copy of your signed model release is attached.",
      eyebrow: params.title,
      heading: "Thank you — you're signed",
      greeting: `Hi ${firstName(params.signerName)},`,
      intro: ["Thanks for signing. A PDF copy of your signed model release is attached for your records."],
      outro: ["If you have any questions, simply reply to this email."],
    },
    attachments,
  });
  const partner = params.role === "partner";
  const owner = await sendClientEmail({
    kind: "document_signed_owner",
    to: BUSINESS.email,
    subject: partner
      ? `Partner release signed — ${params.signerName} (for ${params.primaryName || "client"}'s session)`
      : params.hasSession === false
        ? `Model release signed — ${params.signerName} (no session booked yet)`
        : `Model release signed — ${params.signerName}, ${params.sessionDate}`,
    content: {
      preheader: `${params.signerName} signed their model release.`,
      eyebrow: params.title,
      heading: partner ? "Partner release signed" : "Model release signed",
      intro: [
        params.hasSession === false && !partner
          ? `${params.signerName} signed before booking. It will attach to their session automatically when they book with this email.`
          : `${params.signerName} signed${partner ? ` as a partner for ${params.primaryName || "the client"}'s session` : ""} (session ${params.sessionDate}).`,
        ...params.summary.map((g) => `${g.groupLabel}: ${g.selected.length ? g.selected.join(", ") : "none"}`),
        "The signed PDF is attached.",
      ],
    },
    attachments,
  });
  return { client, owner };
}

// --- Owner notices: client-initiated booking changes ---

export type OwnerBookingNotice = {
  kind: "booked" | "rescheduled" | "canceled";
  booking: BookingForEmail & {
    id: string;
    client_phone?: string | null;
    notes?: string | null;
    amount_paid_cents?: number | null;
  };
  previousStart?: string; // reschedules: the old start time
  previousEnd?: string;
  refundedCents?: number | null; // cancels
  refundFailed?: boolean; // cancels: Stripe refund threw, needs manual refund
};

// Plain email to the studio inbox whenever a client books, reschedules or
// cancels on their own (admin-made changes don't send one — you did them).
// Reply-to is the client so answering goes straight to them.
export async function sendOwnerBookingNotice(
  notice: OwnerBookingNotice,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { ok: false, error: "RESEND_API_KEY is not set." };
  const { booking, kind } = notice;
  const typeName = appointmentTypeName(booking);
  const when = formatTimeRange(booking.start_time, booking.end_time);
  const verb = kind === "booked" ? "New booking" : kind === "rescheduled" ? "Rescheduled" : "Canceled";
  const lines: [string, string][] = [
    ["Client", booking.client_name],
    ["Session", typeName],
    [kind === "rescheduled" ? "New time" : "When", when],
  ];
  if (kind === "rescheduled" && notice.previousStart && notice.previousEnd) {
    lines.push(["Was", formatTimeRange(notice.previousStart, notice.previousEnd)]);
  }
  if (booking.client_email) lines.push(["Email", booking.client_email]);
  if (booking.client_phone) lines.push(["Phone", booking.client_phone]);
  if (kind === "booked" && booking.amount_paid_cents) {
    lines.push(["Paid", formatCents(booking.amount_paid_cents)]);
  }
  if (kind === "canceled") {
    lines.push([
      "Refund",
      notice.refundFailed
        ? "REFUND FAILED — issue it manually in Stripe"
        : notice.refundedCents
          ? formatCents(notice.refundedCents)
          : "None (nothing was paid online)",
    ]);
  }
  if (booking.notes) lines.push(["Notes", booking.notes]);
  const adminUrl = `${SITE_URL}/admin/bookings/${booking.id}`;
  const subject = `${verb}: ${booking.client_name} · ${typeName} · ${formatBusinessDate(booking.start_time)}`;

  try {
    const resend = new Resend(apiKey);
    const { error } = await resend.emails.send({
      from: FROM_ADDRESS,
      to: [BUSINESS.email],
      ...(booking.client_email ? { replyTo: booking.client_email } : {}),
      subject,
      text: [...lines.map(([k, v]) => `${k}: ${v}`), "", `Open in admin: ${adminUrl}`].join("\n"),
      html: `
        <h2>${escapeHtml(verb)}</h2>
        ${lines
          .map(([k, v]) => `<p><strong>${escapeHtml(k)}:</strong> ${escapeHtml(v).replace(/\n/g, "<br />")}</p>`)
          .join("")}
        <p><a href="${escapeHtml(adminUrl)}">Open in admin</a></p>
      `,
    });
    if (error) return { ok: false, error: error.message ?? "Resend error." };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Unknown error." };
  }
}

// Never let an owner notice affect the client's request.
export async function notifyOwner(notice: OwnerBookingNotice): Promise<void> {
  try {
    const result = await sendOwnerBookingNotice(notice);
    if (!result.ok) console.error("Owner booking notice failed:", result.error);
  } catch (err) {
    console.error("Owner booking notice failed:", err);
  }
}

// Sent when the owner records a direct-invoice payment (and leaves "Email
// receipt" checked).
export async function sendInvoicePaymentReceiptEmail(params: {
  clientName: string;
  clientEmail: string;
  invoiceNumber: string;
  amountCents: number;
  methodLabel: string;
  receivedOn: string; // YYYY-MM-DD
  balanceCents: number;
  invoiceUrl: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const paidInFull = params.balanceCents === 0;
  const amount = formatCents(params.amountCents);
  return sendClientEmail({
    kind: "invoice_receipt",
    to: params.clientEmail,
    subject: paidInFull
      ? `Paid in full — thank you (${params.invoiceNumber})`
      : `Payment received — ${amount} (${params.invoiceNumber})`,
    content: {
      preheader: paidInFull ? "Your invoice is paid in full." : `${formatCents(params.balanceCents)} remaining.`,
      eyebrow: "Receipt",
      heading: paidInFull ? "Paid in full — thank you!" : "Payment received",
      greeting: `Hi ${firstName(params.clientName)},`,
      intro: [`Thank you — your ${params.methodLabel} payment of ${amount} has been received.`],
      details: [
        { label: "Invoice", value: params.invoiceNumber },
        { label: "Received", value: formatDateOnly(params.receivedOn) },
        { label: "Amount", value: amount },
        { label: "Remaining balance", value: formatCents(params.balanceCents) },
      ],
      button: { label: "View invoice", url: params.invoiceUrl },
      outro: ["Questions? Just reply to this email."],
    },
  });
}

// Automatic reminder for an unpaid direct invoice (lib/invoiceReminders.ts).
// Like the invoice email, it lists only email-safe payment details.
export async function sendInvoiceReminderEmail(params: {
  clientName: string;
  clientEmail: string;
  invoiceNumber: string;
  kind: "before_due" | "overdue_1" | "overdue_7";
  balanceCents: number;
  dueDate: string; // YYYY-MM-DD
  invoiceUrl: string;
  methodLines: string[];
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const n = params.invoiceNumber;
  const balance = formatCents(params.balanceCents);
  const due = formatDateOnly(params.dueDate);
  const copy = {
    before_due: {
      subject: `Reminder: invoice ${n} is due ${due}`,
      heading: "A friendly reminder",
      intro: `Just a heads-up that invoice ${n} (${balance}) is due on ${due}.`,
    },
    overdue_1: {
      subject: `Invoice ${n} is past due`,
      heading: "Your invoice is past due",
      intro: `Invoice ${n} was due on ${due}, and ${balance} is still outstanding.`,
    },
    overdue_7: {
      subject: `Final reminder: invoice ${n}`,
      heading: "Final reminder",
      intro: `Invoice ${n} was due on ${due}, and ${balance} is still outstanding. Please send payment as soon as you can, or reply if something has come up.`,
    },
  }[params.kind];
  return sendClientEmail({
    kind: "invoice_reminder",
    to: params.clientEmail,
    subject: copy.subject,
    content: {
      preheader: `${balance} outstanding.`,
      eyebrow: "Invoice reminder",
      heading: copy.heading,
      greeting: `Hi ${firstName(params.clientName)},`,
      intro: [copy.intro],
      details: [
        { label: "Invoice", value: n },
        { label: "Due", value: due },
        { label: "Balance due", value: balance },
      ],
      button: { label: "View invoice & payment options", url: params.invoiceUrl },
      outro: [
        "How to pay:",
        ...params.methodLines,
        "Already sent it? Thank you — tap “I've sent payment” on the invoice page so we know to look for it, or just reply to this email.",
      ],
    },
  });
}

// Short plain notification to the owner (payment reports, reminder copies).
export async function sendOwnerNote(params: {
  subject: string;
  lines: string[];
  link?: { label: string; url: string };
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { ok: false, error: "RESEND_API_KEY is not set." };
  const resend = new Resend(apiKey);
  const textLines = [...params.lines, ...(params.link ? ["", `${params.link.label}:`, params.link.url] : [])];
  try {
    const { error } = await resend.emails.send({
      from: FROM_ADDRESS,
      to: [BUSINESS.email],
      subject: params.subject,
      text: textLines.join("\n"),
      html:
        params.lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("") +
        (params.link ? `<p><a href="${escapeHtml(params.link.url)}">${escapeHtml(params.link.label)}</a></p>` : ""),
    });
    if (error) return { ok: false, error: error.message ?? "Resend error." };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Unknown error." };
  }
}
