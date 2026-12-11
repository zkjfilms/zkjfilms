"use client";

import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { AppointmentType } from "@/app/admin/appointment-types/AppointmentTypeList";
import { addMinutesToTime, businessLocalToUtcIso, utcIsoToBusinessDate } from "@/lib/scheduling";
import { STUDIO_ADDRESS } from "@/lib/seo";
import type { DirectMethod, InvoiceProvider, SourceLine } from "@/lib/directInvoices";
import type { PaymentSetup } from "@/lib/paymentSettings";
import DirectInvoiceFields, { initialDirectFields, type DirectFieldsState } from "./DirectInvoiceFields";

type BookingOption = {
  id: string;
  client_name: string;
  client_email: string | null;
  client_phone: string | null;
  start_time: string;
  end_time: string;
  status: string;
};

// appointmentTypeId + startTime (on a dated line) mean "book this on payment" —
// the type supplies the booking's duration. Empty appointmentTypeId = label only.
type LineItem = { date: string; startTime: string; appointmentTypeId: string; description: string; amount: string };

const EMPTY_LINE_ITEM: LineItem = { date: "", startTime: "", appointmentTypeId: "", description: "", amount: "" };

// Mirrors MAX_LINE_BOOKINGS in lib/invoices.ts (a server module, so not imported here).
const MAX_LINE_BOOKINGS = 10;

type BookingMode = "none" | "existing";

export type InvoiceFormInitial = {
  provider: InvoiceProvider;
  clientName: string;
  clientEmail: string;
  clientPhone: string;
  bookingId: string | null;
  lines: SourceLine[];
  dueDate: string;
  location: string;
  notes: string;
  methods: DirectMethod[];
  depositCents: number | null;
  autoReminders: boolean;
};

function sourceLineToFormLine(l: SourceLine): LineItem {
  return {
    date: l.date ?? "",
    startTime: l.booking?.startTime ?? "",
    appointmentTypeId: l.booking?.appointmentTypeId ?? "",
    description: l.description,
    amount: (l.amountCents / 100).toFixed(2),
  };
}

export default function InvoiceForm({
  appointmentTypes,
  bookings,
  onDone,
  onCancel,
  paymentSetup,
  initial,
  editInvoiceId,
}: {
  appointmentTypes: AppointmentType[];
  bookings: BookingOption[];
  onDone: () => void;
  onCancel: () => void;
  paymentSetup: PaymentSetup;
  initial?: InvoiceFormInitial;
  editInvoiceId?: string;
}) {
  const router = useRouter();
  const [clientName, setClientName] = useState(initial?.clientName ?? "");
  const [clientEmail, setClientEmail] = useState(initial?.clientEmail ?? "");
  const [phone, setPhone] = useState(initial?.clientPhone ?? "");
  const [addressLine1, setAddressLine1] = useState("");
  const [addressCity, setAddressCity] = useState("");
  const [addressState, setAddressState] = useState("");
  const [addressPostalCode, setAddressPostalCode] = useState("");
  const [bookingMode, setBookingMode] = useState<BookingMode>(initial?.bookingId ? "existing" : "none");
  const [bookingSearch, setBookingSearch] = useState("");
  const [selectedBookingId, setSelectedBookingId] = useState(initial?.bookingId ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [location, setLocation] = useState(initial?.location || STUDIO_ADDRESS);
  const [pricingAppointmentTypeId, setPricingAppointmentTypeId] = useState("");
  const [lineItems, setLineItems] = useState<LineItem[]>(
    initial?.lines.length ? initial.lines.map(sourceLineToFormLine) : [EMPTY_LINE_ITEM],
  );
  const [dueDate, setDueDate] = useState(initial?.dueDate ?? "");
  const [direct, setDirect] = useState<DirectFieldsState>(
    initial
      ? {
          provider: initial.provider,
          methods: initial.methods,
          deposit: initial.depositCents ? (initial.depositCents / 100).toFixed(2) : "",
          autoReminders: initial.autoReminders,
        }
      : initialDirectFields(paymentSetup),
  );
  const [sendUpdate, setSendUpdate] = useState(true);
  const [emailFailed, setEmailFailed] = useState(false);
  const totalCents = lineItems.reduce((s, i) => s + (Number(i.amount) > 0 ? Math.round(Number(i.amount) * 100) : 0), 0);
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const [error, setError] = useState("");

  const filteredBookings = bookings.filter((b) => {
    const q = bookingSearch.trim().toLowerCase();
    if (!q) return true;
    return b.client_name.toLowerCase().includes(q) || (b.client_email ?? "").toLowerCase().includes(q);
  });

  // "Link existing": selecting a booking fills in what's already known about
  // that client — still editable afterward. Adjusted during render (not in an effect)
  // per React's own guidance for syncing state when a prop/selection changes —
  // avoids the extra render an effect-based sync would cause, and the lint rule
  // that flags setState inside effects for exactly this reason. The key folds in
  // bookingMode (empty string whenever this mode isn't active) so leaving and
  // re-entering "existing" — even with the same booking still selected — re-syncs,
  // matching what a bookingMode-dependent effect would have done. Initializing the
  // synced-key state from the current key (not a sentinel that can never match)
  // avoids a harmless-but-wasteful first render.
  const existingKey = bookingMode === "existing" ? selectedBookingId : "";
  const [syncedExistingKey, setSyncedExistingKey] = useState(existingKey);
  if (existingKey !== syncedExistingKey) {
    setSyncedExistingKey(existingKey);
    const booking = bookingMode === "existing" ? bookings.find((b) => b.id === existingKey) : undefined;
    if (booking) {
      setClientName(booking.client_name);
      setClientEmail(booking.client_email ?? "");
      setPhone(booking.client_phone ?? "");
      // The linked booking's date goes on line 1 so it still shows on the
      // invoice — label only; the booking itself already exists.
      setLineItems((prev) => {
        const next = [...prev];
        next[0] = { ...next[0], date: utcIsoToBusinessDate(booking.start_time) };
        return next;
      });
    }
  }

  // Appointment-type-driven line-item auto-fill: fires whenever the
  // pricing-only dropdown rendered above Line Items changes. Same
  // render-time-sync pattern as the block above; only ever touches line
  // item 0's description/amount, leaving its date/booking and any additional
  // line items alone.
  const priceAppointmentTypeId = pricingAppointmentTypeId;
  const [syncedPriceAppointmentTypeId, setSyncedPriceAppointmentTypeId] = useState(priceAppointmentTypeId);
  if (priceAppointmentTypeId !== syncedPriceAppointmentTypeId) {
    setSyncedPriceAppointmentTypeId(priceAppointmentTypeId);
    const type = appointmentTypes.find((t) => t.id === priceAppointmentTypeId);
    if (type) {
      setLineItems((prev) => {
        const next = [...prev];
        next[0] = { ...next[0], description: type.name, amount: (type.price_cents / 100).toFixed(2) };
        return next;
      });
    }
  }

  function updateLineItem(index: number, field: keyof LineItem, value: string) {
    setLineItems((prev) => prev.map((item, i) => (i === index ? { ...item, [field]: value } : item)));
  }

  // Picking a line's booking type also fills that line's description/amount
  // from the type — but only where they're still blank, never overwriting.
  function setLineItemAppointmentType(index: number, appointmentTypeId: string) {
    const type = appointmentTypes.find((t) => t.id === appointmentTypeId);
    setLineItems((prev) =>
      prev.map((item, i) =>
        i === index
          ? {
              ...item,
              appointmentTypeId,
              description: item.description || (type?.name ?? ""),
              amount: item.amount || (type ? (type.price_cents / 100).toFixed(2) : ""),
            }
          : item,
      ),
    );
  }

  // Start/end of each line that will be booked on payment, keyed by line
  // index; null when the line isn't (fully) set up to book, or would run past
  // midnight (addMinutesToTime doesn't wrap past 24:00, and
  // businessLocalToUtcIso would throw on "25:00").
  const lineBookingRanges = lineItems.map((item) => {
    if (!item.date || !item.startTime || !item.appointmentTypeId) return null;
    const type = appointmentTypes.find((t) => t.id === item.appointmentTypeId);
    if (!type) return null;
    const endTime = addMinutesToTime(item.startTime, type.duration_minutes);
    if (Number(endTime.split(":")[0]) >= 24) return null;
    return {
      date: item.date,
      startIso: businessLocalToUtcIso(item.date, item.startTime),
      endIso: businessLocalToUtcIso(item.date, endTime),
    };
  });

  // Non-blocking heads-up, per booked line: since nothing is held while the
  // invoice is unpaid, flag a line that overlaps an existing booking or
  // another booked line on this invoice (the database would reject the
  // second one on payment) — informational only, never blocks submission.
  // The key resets the warnings during render whenever any line changes;
  // the fetch below still needs a real useEffect (it reaches out to an
  // external system), but its body never calls setState synchronously —
  // only inside the async .then() — since ESLint's
  // react-hooks/set-state-in-effect rule flags any synchronous setState
  // directly in an effect body.
  const lineConflictKey = JSON.stringify(lineBookingRanges);
  const [lineConflicts, setLineConflicts] = useState<number[]>([]);
  const [syncedLineConflictKey, setSyncedLineConflictKey] = useState(lineConflictKey);
  if (lineConflictKey !== syncedLineConflictKey) {
    setSyncedLineConflictKey(lineConflictKey);
    setLineConflicts([]);
  }

  useEffect(() => {
    const ranges: ({ date: string; startIso: string; endIso: string } | null)[] = JSON.parse(lineConflictKey);
    const dates = [...new Set(ranges.flatMap((r) => (r ? [r.date] : [])))];
    if (dates.length === 0) return;
    const overlaps = (a: { startIso: string; endIso: string }, b: { start_time: string; end_time: string }) =>
      new Date(a.startIso) < new Date(b.end_time) && new Date(a.endIso) > new Date(b.start_time);
    let cancelled = false;
    Promise.all(
      dates.map((date) =>
        fetch(`/api/admin/day-view?date=${date}`)
          .then((res) => (res.ok ? res.json() : null))
          .then((data: { bookings?: { start_time: string; end_time: string }[] | null } | null) => data?.bookings ?? [])
          .catch(() => []),
      ),
    ).then((results) => {
      if (cancelled) return;
      const existing = results.flat();
      const conflicts = ranges.flatMap((r, i) => {
        if (!r) return [];
        const hitsExisting = existing.some((b) => overlaps(r, b));
        const hitsOtherLine = ranges.some(
          (other, j) => j !== i && other && overlaps(r, { start_time: other.startIso, end_time: other.endIso }),
        );
        return hitsExisting || hitsOtherLine ? [i] : [];
      });
      setLineConflicts(conflicts);
    });
    return () => {
      cancelled = true;
    };
  }, [lineConflictKey]);

  function addLineItem() {
    setLineItems((prev) => [...prev, { ...EMPTY_LINE_ITEM }]);
  }

  function removeLineItem(index: number) {
    setLineItems((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setStatus("loading");
    setError("");

    if (!clientName.trim() || !clientEmail.trim()) {
      setError("Enter a client name and email.");
      setStatus("error");
      return;
    }

    if (phone.trim().length > 32) {
      setError("Phone must be 32 characters or fewer.");
      setStatus("error");
      return;
    }

    if (notes.trim().length > 450) {
      setError("Booking notes must be 450 characters or fewer.");
      setStatus("error");
      return;
    }

    if (
      addressLine1.trim().length > 100 ||
      addressCity.trim().length > 100 ||
      addressState.trim().length > 100 ||
      addressPostalCode.trim().length > 100
    ) {
      setError("Billing address fields must be 100 characters or fewer.");
      setStatus("error");
      return;
    }

    const nonEmptyLineItems = lineItems
      .map((item, index) => ({ item, range: lineBookingRanges[index] }))
      .filter(({ item }) => item.description.trim() || item.amount.trim());

    if (nonEmptyLineItems.length === 0) {
      setError("Add at least one line item with a description and amount.");
      setStatus("error");
      return;
    }

    const parsedLineItems: {
      date: string | null;
      description: string;
      amountCents: number;
      booking: { appointmentTypeId: string; startTime: string } | null;
    }[] = [];
    for (const { item, range } of nonEmptyLineItems) {
      const amount = Number(item.amount);
      if (!item.description.trim() || !Number.isFinite(amount) || amount <= 0) {
        setError("Every line item needs a description and a valid amount.");
        setStatus("error");
        return;
      }
      const booking = item.date && item.appointmentTypeId ? item.appointmentTypeId : "";
      if (booking && !item.startTime) {
        setError("Every booked line item needs a start time.");
        setStatus("error");
        return;
      }
      if (booking && !range) {
        setError("A booked line item would run past midnight — pick an earlier start time.");
        setStatus("error");
        return;
      }
      parsedLineItems.push({
        date: item.date || null,
        description: item.description.trim(),
        amountCents: Math.round(amount * 100),
        booking: booking ? { appointmentTypeId: booking, startTime: item.startTime } : null,
      });
    }

    if (parsedLineItems.filter((item) => item.booking).length > MAX_LINE_BOOKINGS) {
      setError(`An invoice can book at most ${MAX_LINE_BOOKINGS} line items.`);
      setStatus("error");
      return;
    }

    if (bookingMode === "existing" && !selectedBookingId) {
      setError('Select a booking to link, or choose "None".');
      setStatus("error");
      return;
    }

    if (direct.provider === "direct") {
      if (direct.methods.length === 0) {
        setError("Choose at least one payment method.");
        setStatus("error");
        return;
      }
      if (direct.deposit.trim()) {
        const deposit = Number(direct.deposit);
        if (!Number.isFinite(deposit) || deposit <= 0) {
          setError("Enter a valid deposit.");
          setStatus("error");
          return;
        }
        if (Math.round(deposit * 100) > totalCents) {
          setError("The deposit can't be more than the total.");
          setStatus("error");
          return;
        }
      }
    }

    const billingAddress =
      direct.provider !== "stripe"
        ? null
        : addressLine1.trim() || addressCity.trim() || addressState.trim() || addressPostalCode.trim()
        ? {
            line1: addressLine1.trim(),
            city: addressCity.trim(),
            state: addressState.trim(),
            postalCode: addressPostalCode.trim(),
          }
        : null;

    const bookingId = bookingMode === "existing" ? selectedBookingId || null : null;

    try {
      const response = await fetch(editInvoiceId ? `/api/admin/invoices/${editInvoiceId}` : "/api/admin/invoices", {
        method: editInvoiceId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientName: clientName.trim(),
          clientEmail: clientEmail.trim(),
          bookingId,
          lineItems: parsedLineItems,
          bookingNotes: notes.trim() || null,
          location: location.trim() || null,
          dueDate: dueDate || null,
          clientPhone: phone.trim() || null,
          billingAddress,
          provider: direct.provider,
          direct:
            direct.provider === "direct"
              ? {
                  methods: direct.methods,
                  depositCents: direct.deposit ? Math.round(Number(direct.deposit) * 100) : null,
                  autoReminders: direct.autoReminders,
                }
              : null,
          ...(editInvoiceId ? { full: true, sendUpdate } : {}),
        }),
      });
      const data: { error?: string; emailFailed?: boolean } = await response.json();
      if (!response.ok) {
        setError(data.error ?? "Something went wrong. Please try again.");
        setStatus("error");
        return;
      }

      if (data.emailFailed) {
        setEmailFailed(true);
        setStatus("idle");
        setTimeout(() => {
          router.refresh();
          onDone();
        }, 4000);
        return;
      }

      setStatus("idle");
      router.refresh();
      onDone();
    } catch {
      setError("Something went wrong. Please try again.");
      setStatus("error");
    }
  }

  return (
    <form onSubmit={handleSubmit} className="max-w-lg space-y-4 border border-border p-6">
      <div>
        <label htmlFor="clientName" className="block text-xs uppercase tracking-[0.15em] text-muted">
          Client name
        </label>
        <input
          id="clientName"
          type="text"
          required
          value={clientName}
          onChange={(e: ChangeEvent<HTMLInputElement>) => setClientName(e.target.value)}
          className="mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent"
        />
      </div>

      <div>
        <label htmlFor="clientEmail" className="block text-xs uppercase tracking-[0.15em] text-muted">
          Client email
        </label>
        <input
          id="clientEmail"
          type="email"
          required
          value={clientEmail}
          onChange={(e: ChangeEvent<HTMLInputElement>) => setClientEmail(e.target.value)}
          className="mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent"
        />
      </div>

      <div>
        <label htmlFor="phone" className="block text-xs uppercase tracking-[0.15em] text-muted">
          Phone (optional)
        </label>
        <input
          id="phone"
          type="tel"
          value={phone}
          onChange={(e: ChangeEvent<HTMLInputElement>) => setPhone(e.target.value)}
          className="mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent"
        />
      </div>

      {direct.provider === "stripe" && (
        <div>
          <p className="mb-2 block text-xs uppercase tracking-[0.15em] text-muted">Billing address (optional)</p>
          <input
            type="text"
            placeholder="Address line 1"
            value={addressLine1}
            onChange={(e: ChangeEvent<HTMLInputElement>) => setAddressLine1(e.target.value)}
            className="mb-3 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent"
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <input
              type="text"
              placeholder="City"
              value={addressCity}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setAddressCity(e.target.value)}
              className="border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent"
            />
            <input
              type="text"
              placeholder="State"
              value={addressState}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setAddressState(e.target.value)}
              className="border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent"
            />
            <input
              type="text"
              placeholder="ZIP"
              value={addressPostalCode}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setAddressPostalCode(e.target.value)}
              className="border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent"
            />
          </div>
        </div>
      )}

      <div>
        <p className="mb-2 block text-xs uppercase tracking-[0.15em] text-muted">Booking</p>
        <div className="flex gap-4 text-sm text-foreground">
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="bookingMode"
              checked={bookingMode === "none"}
              onChange={() => setBookingMode("none")}
              className="h-4 w-4 border-border accent-accent"
            />
            None
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="bookingMode"
              checked={bookingMode === "existing"}
              onChange={() => setBookingMode("existing")}
              className="h-4 w-4 border-border accent-accent"
            />
            Link existing
          </label>
        </div>

        {bookingMode === "existing" && (
          <div className="mt-3 space-y-2">
            <input
              type="text"
              placeholder="Search by name or email"
              value={bookingSearch}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setBookingSearch(e.target.value)}
              className="w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent"
            />
            <select
              value={selectedBookingId}
              onChange={(e: ChangeEvent<HTMLSelectElement>) => setSelectedBookingId(e.target.value)}
              className="w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent"
            >
              <option value="">Select a booking</option>
              {filteredBookings.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.client_name} — {new Date(b.start_time).toLocaleString("en-US")}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <div>
        <div className="mb-3">
          <label htmlFor="pricingAppointmentType" className="block text-xs uppercase tracking-[0.15em] text-muted">
            Appointment type (optional — auto-fills a line item)
          </label>
          <select
            id="pricingAppointmentType"
            value={pricingAppointmentTypeId}
            onChange={(e: ChangeEvent<HTMLSelectElement>) => setPricingAppointmentTypeId(e.target.value)}
            className="mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent"
          >
            <option value="">Select appointment type</option>
            {appointmentTypes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
        <p className="mb-2 block text-xs uppercase tracking-[0.15em] text-muted">
          Line items (date optional — add a time &amp; type to book it on payment)
        </p>
        <div className="space-y-3">
          {lineItems.map((item, index) => (
            <div key={index} className="space-y-2">
              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="date"
                  aria-label="Line item date"
                  value={item.date}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => updateLineItem(index, "date", e.target.value)}
                  className="w-36 border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent"
                />
                <input
                  type="text"
                  placeholder="Description"
                  value={item.description}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => updateLineItem(index, "description", e.target.value)}
                  className="min-w-[10rem] flex-1 border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent"
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="Amount ($)"
                  value={item.amount}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => updateLineItem(index, "amount", e.target.value)}
                  className="w-28 border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent"
                />
                {lineItems.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeLineItem(index)}
                    className="text-xs text-muted underline-offset-4 transition-colors hover:text-red-700 hover:underline"
                  >
                    Remove
                  </button>
                )}
              </div>
              {item.date && (
                <div className="flex flex-wrap items-center gap-3 pl-1 text-sm">
                  <span className="text-xs uppercase tracking-[0.15em] text-muted">Book</span>
                  <select
                    aria-label="Line item booking type"
                    value={item.appointmentTypeId}
                    onChange={(e: ChangeEvent<HTMLSelectElement>) => setLineItemAppointmentType(index, e.target.value)}
                    className="min-w-[10rem] flex-1 border-b border-border bg-transparent py-1 text-foreground outline-none focus:border-accent"
                  >
                    <option value="">Don&apos;t book</option>
                    {appointmentTypes.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.duration_minutes} min)
                      </option>
                    ))}
                  </select>
                  {item.appointmentTypeId && (
                    <input
                      type="time"
                      aria-label="Line item start time"
                      value={item.startTime}
                      onChange={(e: ChangeEvent<HTMLInputElement>) => updateLineItem(index, "startTime", e.target.value)}
                      className="w-28 border-b border-border bg-transparent py-1 text-foreground outline-none focus:border-accent"
                    />
                  )}
                </div>
              )}
              {lineConflicts.includes(index) && (
                <p className="pl-1 text-xs text-amber-700">⚠ This time overlaps another booking.</p>
              )}
            </div>
          ))}
        </div>
        <button
          type="button"
          onClick={addLineItem}
          className="mt-3 text-xs text-muted underline-offset-4 transition-colors hover:text-foreground hover:underline"
        >
          Add line item
        </button>
        {lineItems.some((item) => item.date && item.appointmentTypeId) && (
          <div className="mt-4 space-y-4">
            <div>
              <label htmlFor="location" className="block text-xs uppercase tracking-[0.15em] text-muted">
                Session location (shown on the invoice, confirmation &amp; calendar invite)
              </label>
              <input
                id="location"
                type="text"
                value={location}
                onChange={(e: ChangeEvent<HTMLInputElement>) => setLocation(e.target.value)}
                maxLength={140}
                placeholder={STUDIO_ADDRESS}
                className="mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent"
              />
            </div>
            <div>
              <label htmlFor="notes" className="block text-xs uppercase tracking-[0.15em] text-muted">
                Booking notes (optional — saved on each booked line&apos;s booking)
              </label>
              <textarea
                id="notes"
                value={notes}
                onChange={(e: ChangeEvent<HTMLTextAreaElement>) => setNotes(e.target.value)}
                rows={2}
                maxLength={450}
                className="mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent"
              />
            </div>
          </div>
        )}
      </div>

      <DirectInvoiceFields
        value={direct}
        onChange={setDirect}
        setup={paymentSetup}
        totalCents={totalCents}
        providerLocked={!!editInvoiceId}
      />

      <div>
        <label htmlFor="dueDate" className="block text-xs uppercase tracking-[0.15em] text-muted">
          Due date (optional — defaults to 30 days)
        </label>
        <input
          id="dueDate"
          type="date"
          value={dueDate}
          onChange={(e: ChangeEvent<HTMLInputElement>) => setDueDate(e.target.value)}
          className="mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent"
        />
      </div>

      {error && <p className="text-xs text-red-700">{error}</p>}
      {emailFailed && (
        <p className="text-xs text-amber-700">
          Invoice created, but the email didn&apos;t send — copy the link from the list and send it yourself.
        </p>
      )}

      {editInvoiceId && (
        <label className="flex items-center gap-2 text-sm text-foreground">
          <input type="checkbox" checked={sendUpdate} onChange={(e) => setSendUpdate(e.target.checked)} />
          Email the updated invoice to the client
        </label>
      )}

      <div className="flex items-center gap-4">
        <button
          type="submit"
          disabled={status === "loading" || emailFailed}
          className="border border-foreground px-6 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background disabled:cursor-not-allowed disabled:opacity-50"
        >
          {status === "loading" ? "Sending…" : editInvoiceId ? "Save changes" : "Send invoice"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={status === "loading"}
          className="text-xs uppercase tracking-[0.2em] text-muted transition-colors hover:text-foreground disabled:opacity-50"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
