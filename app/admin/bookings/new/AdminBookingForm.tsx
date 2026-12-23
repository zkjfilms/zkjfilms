"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  seriesDates,
  type AdminBookingPayload,
  type PaymentInput,
  type RepeatInput,
} from "@/lib/adminBooking";
import { addMinutesToTime, formatClockTime } from "@/lib/scheduling";
import { formatBusinessDate, formatDateOnly } from "@/lib/format";
import type { DirectoryClient } from "@/lib/clientDirectory";
import { capitalizeName } from "@/lib/names";
import ClashWarnings, { type DateWarnings } from "./ClashWarnings";
import type { PaymentSetup } from "@/lib/paymentSettings";
import PaymentFields, { type PaymentState } from "./PaymentFields";

type TypeOption = {
  id: string;
  name: string;
  duration_minutes: number;
  price_cents: number | null;
  active: boolean;
  booking_document: string | null;
  couples?: boolean | null;
};

type Initial = {
  date: string;
  start: string;
  type: string;
  name: string;
  email: string;
  phone: string;
};

type Result = {
  bookingIds: string[];
  emailSent: boolean;
  invoiceUrl: string | null;
  invoiceError: string | null;
  name: string;
  email: string;
  phone: string;
  firstDate: string;
  count: number;
  sentEmailRequested: boolean;
  invoiceRequested: boolean;
  document: { created: boolean; emailed: boolean; signed: boolean } | null;
};

const LABEL = "block text-xs uppercase tracking-[0.15em] text-muted";
const FIELD =
  "mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent";
const BUTTON =
  "border border-foreground px-6 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background disabled:cursor-not-allowed disabled:opacity-50";

function centsToDollars(cents: number | null | undefined): string {
  return cents ? (cents / 100).toFixed(2) : "";
}

function dollarsToCents(v: string): number {
  return Math.round(parseFloat(v) * 100);
}

export default function AdminBookingForm({
  types,
  clients,
  initial,
  paymentSetup,
}: {
  types: TypeOption[];
  clients: DirectoryClient[];
  initial: Initial;
  paymentSetup: PaymentSetup;
}) {
  const router = useRouter();
  const initialType = types.find((t) => t.id === initial.type);
  const initialStart = initial.start;

  const [name, setName] = useState(initial.name);
  const [email, setEmail] = useState(initial.email);
  const [phone, setPhone] = useState(initial.phone);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [typeId, setTypeId] = useState(initialType?.id ?? "");
  const [date, setDate] = useState(initial.date);
  const [start, setStart] = useState(initialStart);
  const [end, setEnd] = useState(
    initialType && initialStart
      ? addMinutesToTime(initialStart, initialType.duration_minutes)
      : "",
  );
  const [payment, setPayment] = useState<PaymentState>({
    kind: "free",
    amount: centsToDollars(initialType?.price_cents),
    method: "cash",
    dueDate: "",
    provider: paymentSetup.defaultProvider,
  });
  const [repeatOn, setRepeatOn] = useState(false);
  const [every, setEvery] = useState<RepeatInput["every"]>("weekly");
  const [count, setCount] = useState(4);
  const [notes, setNotes] = useState("");
  const [internalNotes, setInternalNotes] = useState("");
  const [sendEmail, setSendEmail] = useState(true);
  const [sendDocument, setSendDocument] = useState(true);
  const [partnerName, setPartnerName] = useState("");
  const [partnerEmail, setPartnerEmail] = useState("");

  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [warnings, setWarnings] = useState<DateWarnings[] | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  const needle = name.trim().toLowerCase();
  const suggestions =
    needle.length === 0
      ? []
      : clients
          .filter(
            (c) =>
              c.name.toLowerCase().includes(needle) ||
              (c.email ?? "").toLowerCase().includes(needle),
          )
          .slice(0, 8);

  function pickClient(c: DirectoryClient) {
    setName(c.name);
    setEmail(c.email ?? "");
    setPhone(c.phone ?? "");
    setShowSuggestions(false);
  }

  function recomputeEnd(nextStart: string, nextTypeId: string) {
    const t = types.find((x) => x.id === nextTypeId);
    if (t && nextStart) setEnd(addMinutesToTime(nextStart, t.duration_minutes));
  }

  function handleTypeChange(id: string) {
    setTypeId(id);
    recomputeEnd(start, id);
    const t = types.find((x) => x.id === id);
    if (t) setPayment((p) => ({ ...p, amount: centsToDollars(t.price_cents) }));
  }

  function handleStartChange(value: string) {
    setStart(value);
    recomputeEnd(value, typeId);
  }

  const hasEmail = email.trim().length > 0;
  const selectedType = types.find((x) => x.id === typeId);
  const typeHasDocument = !!selectedType?.booking_document;
  const typeIsCouples = typeHasDocument && !!selectedType?.couples;
  const hasPartnerEmail = typeIsCouples && partnerName.trim().length > 0 && partnerEmail.trim().length > 0;
  const canSendDocument = hasEmail || hasPartnerEmail;

  const repeat: RepeatInput | null = repeatOn ? { every, count } : null;
  const previewDates =
    repeatOn && date && count >= 2 && count <= 12
      ? seriesDates(date, repeat)
      : [];

  function buildPayment(): PaymentInput | string {
    if (payment.kind === "free") return { kind: "free" };
    const amountCents = dollarsToCents(payment.amount);
    if (!Number.isInteger(amountCents) || amountCents <= 0)
      return "Enter a valid payment amount.";
    if (payment.kind === "paid")
      return { kind: "paid", amountCents, method: payment.method };
    if (!hasEmail) return "Add the client's email to send an invoice.";
    return { kind: "invoice", amountCents, dueDate: payment.dueDate || null, provider: payment.provider };
  }

  async function submit(force: boolean) {
    setError("");
    const paymentInput = buildPayment();
    if (typeof paymentInput === "string") {
      setError(paymentInput);
      return;
    }
    const payload: AdminBookingPayload = {
      appointmentTypeId: typeId,
      date,
      startTime: start,
      endTime: end,
      clientName: name.trim(),
      clientEmail: email.trim() || null,
      clientPhone: phone.trim() || null,
      notes: notes.trim() || null,
      internalNotes: internalNotes.trim() || null,
      payment: paymentInput,
      repeat,
      sendEmail: sendEmail && hasEmail,
      // The server only emails the client's copy when they have an email;
      // the partner's copy goes out on its own.
      sendDocument: sendDocument && canSendDocument,
      sendDocumentRequested: sendDocument && canSendDocument,
      partnerName: typeIsCouples ? partnerName.trim() || null : null,
      partnerEmail: typeIsCouples ? partnerEmail.trim() || null : null,
      force,
    };

    setPending(true);
    try {
      const res = await fetch("/api/admin/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));

      if (res.status === 409 && data.needsConfirmation) {
        setWarnings(data.warnings ?? []);
        return;
      }
      if (!res.ok) {
        setWarnings(null);
        setError(data.error ?? "Something went wrong. Please try again.");
        return;
      }
      setWarnings(null);
      setResult({
        bookingIds: data.bookingIds,
        emailSent: data.emailSent === true,
        invoiceUrl: data.invoiceUrl ?? null,
        invoiceError: data.invoiceError ?? null,
        name: payload.clientName,
        email: payload.clientEmail ?? "",
        phone: payload.clientPhone ?? "",
        firstDate: date,
        count: data.bookingIds.length,
        sentEmailRequested: payload.sendEmail,
        invoiceRequested: payment.kind === "invoice",
        document: data.document?.created
          ? { created: true, emailed: data.document.emailed === true, signed: data.document.signed === true }
          : null,
      });
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setPending(false);
    }
  }

  function bookAnother(r: Result, href: string) {
    setName(r.name);
    setEmail(r.email);
    setPhone(r.phone);
    setPartnerName("");
    setPartnerEmail("");
    setTypeId("");
    setDate("");
    setStart("");
    setEnd("");
    setPayment({ kind: "free", amount: "", method: "cash", dueDate: "", provider: paymentSetup.defaultProvider });
    setRepeatOn(false);
    setEvery("weekly");
    setCount(4);
    setNotes("");
    setInternalNotes("");
    setSendEmail(true);
    setSendDocument(true);
    setWarnings(null);
    setError("");
    setResult(null);
    router.replace(href);
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void submit(false);
  }

  if (result) {
    const another = new URLSearchParams({ name: result.name });
    if (result.email) another.set("email", result.email);
    if (result.phone) another.set("phone", result.phone);
    const when = formatBusinessDate(
      `${result.firstDate}T12:00:00Z`,
    );
    return (
      <div className="space-y-4 border border-border p-6">
        <p className="text-foreground">
          Booked {result.name} for {when} at {formatClockTime(start)}
          {result.count > 1 ? ` and ${result.count - 1} more` : ""}.
        </p>
        <p className="text-sm text-muted">
          {result.emailSent
            ? "Confirmation email sent"
            : !result.email
              ? "No email on file — share the client's manage link from the booking page"
              : result.sentEmailRequested
              ? "Confirmation email not sent"
              : "Confirmation email not sent (not requested)"}
        </p>
        {result.document && (
          <p className="text-sm text-muted">
            {result.document.signed
              ? "Model release already signed (sent before booking) — attached to this booking"
              : result.document.emailed
                ? "Model release sent"
                : "Model release created (not emailed) — copy the signing link from the booking page"}
          </p>
        )}
        {result.invoiceRequested && (
          <p className="text-sm text-muted">
            {result.invoiceError ? (
              `Invoice failed: ${result.invoiceError}`
            ) : result.invoiceUrl ? (
              <a
                href={result.invoiceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-foreground"
              >
                Invoice sent
              </a>
            ) : (
              "Invoice sent"
            )}
          </p>
        )}
        <div className="flex flex-wrap gap-6 text-xs uppercase tracking-[0.15em]">
          <Link
            href={`/admin/bookings/${result.bookingIds[0]}`}
            className="text-foreground hover:underline"
          >
            View booking
          </Link>
          <button
            type="button"
            onClick={() => bookAnother(result, `/admin/bookings/new?${another}`)}
            className="text-xs uppercase tracking-[0.15em] text-foreground hover:underline"
          >
            Book another for {result.name}
          </button>
          <Link href="/admin/bookings" className="text-muted hover:text-foreground">
            Back to bookings
          </Link>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="relative">
        <label htmlFor="client-name" className={LABEL}>
          Client name
        </label>
        <input
          id="client-name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setShowSuggestions(true);
          }}
          onFocus={() => setShowSuggestions(true)}
          onBlur={() => {
            setName((n) => capitalizeName(n));
            setTimeout(() => setShowSuggestions(false), 150);
          }}
          autoComplete="off"
          autoCapitalize="words"
          required
          className={FIELD}
        />
        {showSuggestions && suggestions.length > 0 && (
          <ul className="absolute z-10 mt-1 w-full border border-border bg-background">
            {suggestions.map((c) => (
              <li key={`${c.name}|${c.email ?? ""}`}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => pickClient(c)}
                  className="block w-full px-3 py-2 text-left text-sm text-foreground hover:bg-foreground/[0.05]"
                >
                  {c.name}{" "}
                  <span className="text-muted">{c.email ?? "no email"}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="client-email" className={LABEL}>
            Email (optional)
          </label>
          <input
            id="client-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={FIELD}
          />
        </div>
        <div>
          <label htmlFor="client-phone" className={LABEL}>
            Phone (optional)
          </label>
          <input
            id="client-phone"
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className={FIELD}
          />
        </div>
      </div>

      <div>
        <label htmlFor="type" className={LABEL}>
          Appointment type
        </label>
        <select
          id="type"
          value={typeId}
          onChange={(e) => handleTypeChange(e.target.value)}
          required
          className={FIELD}
        >
          <option value="" disabled>
            Select one
          </option>
          {types.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
              {t.active ? "" : " (inactive)"}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div>
          <label htmlFor="date" className={LABEL}>
            Date
          </label>
          <input
            id="date"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            required
            className={FIELD}
          />
        </div>
        <div>
          <label htmlFor="start" className={LABEL}>
            Start
          </label>
          <input
            id="start"
            type="time"
            step={300}
            value={start}
            onChange={(e) => handleStartChange(e.target.value)}
            required
            className={FIELD}
          />
        </div>
        <div>
          <label htmlFor="end" className={LABEL}>
            End
          </label>
          <input
            id="end"
            type="time"
            step={300}
            value={end}
            onChange={(e) => setEnd(e.target.value)}
            required
            className={FIELD}
          />
        </div>
      </div>

      <PaymentFields
        value={payment}
        onChange={setPayment}
        invoiceDisabledReason={hasEmail ? null : "Needs the client's email"}
        setup={paymentSetup}
      />

      <div>
        <label className="flex items-center gap-2 text-sm text-foreground">
          <input
            type="checkbox"
            checked={repeatOn}
            onChange={(e) => setRepeatOn(e.target.checked)}
          />
          Repeat
        </label>
        {repeatOn && (
          <div className="mt-4 space-y-3">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="every" className={LABEL}>
                  Frequency
                </label>
                <select
                  id="every"
                  value={every}
                  onChange={(e) => setEvery(e.target.value as RepeatInput["every"])}
                  className={FIELD}
                >
                  <option value="weekly">Weekly</option>
                  <option value="every_2_weeks">Every 2 weeks</option>
                  <option value="monthly">Monthly</option>
                </select>
              </div>
              <div>
                <label htmlFor="count" className={LABEL}>
                  Number of sessions (2–12)
                </label>
                <input
                  id="count"
                  type="number"
                  min={2}
                  max={12}
                  value={count}
                  onChange={(e) => setCount(Number(e.target.value))}
                  className={FIELD}
                />
              </div>
            </div>
            {previewDates.length > 0 && (
              <ul className="text-sm text-muted">
                {previewDates.map((d) => (
                  <li key={d}>{formatDateOnly(d)}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div>
        <label htmlFor="notes" className={LABEL}>
          Client notes
        </label>
        <textarea
          id="notes"
          rows={2}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className={`${FIELD} resize-none`}
        />
      </div>
      <div>
        <label htmlFor="internal-notes" className={LABEL}>
          Private notes — only you see these
        </label>
        <textarea
          id="internal-notes"
          rows={2}
          value={internalNotes}
          onChange={(e) => setInternalNotes(e.target.value)}
          className={`${FIELD} resize-none`}
        />
      </div>

      <div>
        <label
          className={`flex items-center gap-2 text-sm ${hasEmail ? "text-foreground" : "text-muted"}`}
        >
          <input
            type="checkbox"
            checked={sendEmail && hasEmail}
            disabled={!hasEmail}
            onChange={(e) => setSendEmail(e.target.checked)}
          />
          Send confirmation email
        </label>
        {!hasEmail && (
          <p className="mt-1 text-xs text-muted">
            No email — share the client&apos;s manage link from the booking page instead.
          </p>
        )}
      </div>

      {typeIsCouples && (
        <fieldset className="space-y-3 border border-border p-4">
          <legend className="px-2 text-xs uppercase tracking-[0.15em] text-muted">Partner (couples session)</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="partner-name" className={LABEL}>
                Partner&apos;s name
              </label>
              <input
                id="partner-name"
                value={partnerName}
                onChange={(e) => setPartnerName(e.target.value)}
                onBlur={() => setPartnerName((n) => capitalizeName(n))}
                className={FIELD}
              />
            </div>
            <div>
              <label htmlFor="partner-email" className={LABEL}>
                Partner&apos;s email (optional)
              </label>
              <input
                id="partner-email"
                type="email"
                value={partnerEmail}
                onChange={(e) => setPartnerEmail(e.target.value)}
                className={FIELD}
              />
            </div>
          </div>
          <p className="text-xs text-muted">
            The partner gets their own copy of the release. The release only counts once both are signed. You can
            also add the partner later from the booking page.
          </p>
        </fieldset>
      )}

      {typeHasDocument && (
        <div>
          <label
            className={`flex items-center gap-2 text-sm ${canSendDocument ? "text-foreground" : "text-muted"}`}
          >
            <input
              type="checkbox"
              checked={sendDocument && canSendDocument}
              disabled={!canSendDocument}
              onChange={(e) => setSendDocument(e.target.checked)}
            />
            {typeIsCouples ? "Send model releases" : "Send model release"}
          </label>
          {!hasEmail && (
            <p className="mt-1 text-xs text-muted">
              No client email — copy their signing link from the booking page
            </p>
          )}
        </div>
      )}

      {warnings && (
        <ClashWarnings
          warnings={warnings}
          pending={pending}
          onConfirm={() => void submit(true)}
          onDismiss={() => setWarnings(null)}
        />
      )}

      {error && <p className="text-xs text-red-700">{error}</p>}

      <div className="flex gap-3">
        <button type="submit" disabled={pending} className={BUTTON}>
          {pending ? "Booking…" : "Book client"}
        </button>
        <Link
          href="/admin/bookings"
          className="px-2 py-2 text-xs uppercase tracking-[0.15em] text-muted transition-colors hover:text-foreground"
        >
          Cancel
        </Link>
      </div>
    </form>
  );
}
