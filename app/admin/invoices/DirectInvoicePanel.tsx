"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatCents, formatDateOnly, formatBusinessDate } from "@/lib/format";
import {
  DIRECT_METHODS,
  METHOD_LABELS,
  RECORD_METHODS,
  REMINDER_LABELS,
  directEditMode,
  type DirectMethod,
  type DirectSummary,
  type RecordMethod,
  type ReminderKind,
} from "@/lib/directInvoices";
import type { PaymentSetup } from "@/lib/paymentSettings";

export type PanelPayment = {
  id: string;
  amount_cents: number;
  method: RecordMethod;
  received_on: string;
  note: string | null;
};
export type PanelReport = {
  id: string;
  method: DirectMethod;
  amount_cents: number | null;
  note: string | null;
  created_at: string;
  resolved_at: string | null;
};
export type PanelReminder = { kind: ReminderKind; sent_at: string };
export type PanelInvoice = {
  id: string;
  status: string;
  hosted_invoice_url: string | null;
  due_date: string | null;
  payment_methods: DirectMethod[] | null;
  auto_reminders: boolean | null;
  line_bookings_booked_at: string | null;
  invoice_payments: PanelPayment[];
  invoice_payment_reports: PanelReport[];
  invoice_reminders: PanelReminder[];
};

const LABEL = "block text-xs uppercase tracking-[0.15em] text-muted";
const FIELD = "mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent";
const LINK =
  "text-xs text-muted underline-offset-4 transition-colors hover:text-foreground hover:underline disabled:opacity-50";
const BUTTON =
  "border border-foreground px-4 py-1.5 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background disabled:opacity-50";

const dollars = (cents: number) => (cents / 100).toFixed(2);

type SendResult = { ok: true; data: Record<string, unknown> } | { ok: false; error: string };

async function send(url: string, method: string, body?: unknown): Promise<SendResult> {
  try {
    const res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data: Record<string, unknown> = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: typeof data.error === "string" ? data.error : "Something went wrong." };
    return { ok: true, data };
  } catch {
    return { ok: false, error: "Something went wrong." };
  }
}

export default function DirectInvoicePanel({
  invoice,
  summary,
  today,
  setup,
  onFullEdit,
}: {
  invoice: PanelInvoice;
  summary: DirectSummary;
  today: string;
  setup: PaymentSetup;
  onFullEdit: () => void;
}) {
  const router = useRouter();
  const [section, setSection] = useState<null | "record" | "edit" | "history">(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmUndo, setConfirmUndo] = useState<string | null>(null);

  const openReports = invoice.invoice_payment_reports
    .filter((r) => r.resolved_at === null)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const latestReport = openReports.at(-1) ?? null;
  const methods = invoice.payment_methods ?? [];
  const isOpen = invoice.status === "open" && summary.status !== "paid";

  // Record-payment and limited-edit fields are (re)seeded from the current
  // props when the section is opened, since the panel stays mounted across
  // router.refresh().
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<RecordMethod>("zelle");
  const [receivedOn, setReceivedOn] = useState(today);
  const [note, setNote] = useState("");
  const [sendReceipt, setSendReceipt] = useState(true);
  const [editDue, setEditDue] = useState("");
  const [editMethods, setEditMethods] = useState<DirectMethod[]>([]);

  function toggleRecord() {
    if (section === "record") {
      setSection(null);
      return;
    }
    setAmount(
      dollars(
        latestReport?.amount_cents && latestReport.amount_cents <= summary.balanceCents
          ? latestReport.amount_cents
          : summary.balanceCents,
      ),
    );
    setMethod(latestReport?.method ?? methods[0] ?? "zelle");
    setReceivedOn(today);
    setNote("");
    setSection("record");
  }

  async function run(fn: () => Promise<SendResult>, success: (data: Record<string, unknown>) => string) {
    setBusy(true);
    setError("");
    setNotice("");
    const result = await fn();
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return false;
    }
    setNotice(success(result.data));
    router.refresh();
    return true;
  }

  async function recordPayment() {
    const amountCents = Math.round(Number(amount) * 100);
    if (!Number.isInteger(amountCents) || amountCents <= 0) {
      setError("Enter a payment amount.");
      return;
    }
    const ok = await run(
      () =>
        send(`/api/admin/invoices/${invoice.id}/payments`, "POST", {
          amountCents,
          method,
          receivedOn,
          note,
          sendReceipt,
        }),
      (data) => (data.receiptFailed ? "Payment recorded, but the receipt email didn't send." : "Payment recorded."),
    );
    if (ok) {
      setSection(null);
      setNote("");
    }
  }

  async function undo(paymentId: string) {
    setConfirmUndo(null);
    await run(() => send(`/api/admin/invoices/${invoice.id}/payments/${paymentId}`, "DELETE"), () => "Payment removed.");
  }

  async function saveLimitedEdit() {
    const ok = await run(
      () =>
        send(`/api/admin/invoices/${invoice.id}`, "PATCH", {
          ...(editDue ? { dueDate: editDue } : {}),
          methods: editMethods,
        }),
      () => "Saved.",
    );
    if (ok) setSection(null);
  }

  async function toggleReminders(on: boolean) {
    await run(
      () => send(`/api/admin/invoices/${invoice.id}`, "PATCH", { autoReminders: on }),
      () => (on ? "Automatic reminders on." : "Automatic reminders off."),
    );
  }

  async function copyLink() {
    if (!invoice.hosted_invoice_url) return;
    try {
      await navigator.clipboard.writeText(invoice.hosted_invoice_url);
      setNotice("Link copied.");
    } catch {
      setError("Couldn't copy — open the invoice with View and copy the address.");
    }
  }

  function startEdit() {
    setError("");
    if (directEditMode({ paymentCount: invoice.invoice_payments.length, lineBookingsBookedAt: invoice.line_bookings_booked_at }) === "full") {
      onFullEdit();
    } else {
      if (section === "edit") {
        setSection(null);
        return;
      }
      setEditDue(invoice.due_date ?? "");
      setEditMethods(methods.filter((m) => setup.configuredMethods.includes(m)));
      setSection("edit");
    }
  }

  if (invoice.status === "void") return null;

  return (
    <div className="mt-3 space-y-3">
      {latestReport && (
        <div className="flex flex-wrap items-center gap-3 border border-accent/40 px-3 py-2 text-xs text-foreground">
          <span className="uppercase tracking-[0.15em] text-accent">Payment reported</span>
          <span className="text-muted">
            {METHOD_LABELS[latestReport.method]}
            {latestReport.amount_cents ? ` · ${formatCents(latestReport.amount_cents)}` : ""}
            {" · "}
            {formatBusinessDate(latestReport.created_at)}
            {latestReport.note ? ` · “${latestReport.note}”` : ""}
          </span>
          <button
            type="button"
            className={LINK}
            disabled={busy}
            onClick={() => void run(() => send(`/api/admin/invoices/${invoice.id}/reports/dismiss`, "POST"), () => "Dismissed.")}
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-4">
        {isOpen && (
          <button type="button" className={LINK} onClick={toggleRecord}>
            Record payment
          </button>
        )}
        <button type="button" className={LINK} onClick={() => setSection(section === "history" ? null : "history")}>
          Payments ({invoice.invoice_payments.length})
        </button>
        <button type="button" className={LINK} onClick={() => void copyLink()}>
          Copy link
        </button>
        {invoice.status === "open" && (
          <button type="button" className={LINK} onClick={startEdit}>
            Edit
          </button>
        )}
        {invoice.status === "open" && (
          <label className="flex items-center gap-2 text-xs text-muted">
            <input
              type="checkbox"
              checked={invoice.auto_reminders ?? true}
              disabled={busy}
              onChange={(e) => void toggleReminders(e.target.checked)}
            />
            Reminders
          </label>
        )}
      </div>

      {section === "record" && (
        <div className="space-y-3 border border-border p-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor={`pay-amount-${invoice.id}`} className={LABEL}>Amount ($)</label>
              <input id={`pay-amount-${invoice.id}`} type="number" min="0.01" step="0.01" value={amount}
                onChange={(e) => setAmount(e.target.value)} className={FIELD} />
            </div>
            <div>
              <label htmlFor={`pay-method-${invoice.id}`} className={LABEL}>Method</label>
              <select id={`pay-method-${invoice.id}`} value={method}
                onChange={(e) => setMethod(e.target.value as RecordMethod)} className={FIELD}>
                {RECORD_METHODS.map((m) => (
                  <option key={m} value={m}>{METHOD_LABELS[m]}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={`pay-date-${invoice.id}`} className={LABEL}>Received</label>
              <input id={`pay-date-${invoice.id}`} type="date" max={today} value={receivedOn}
                onChange={(e) => setReceivedOn(e.target.value)} className={FIELD} />
            </div>
          </div>
          <div>
            <label htmlFor={`pay-note-${invoice.id}`} className={LABEL}>Note (optional)</label>
            <input id={`pay-note-${invoice.id}`} type="text" maxLength={300} value={note}
              onChange={(e) => setNote(e.target.value)} className={FIELD} />
          </div>
          <label className="flex items-center gap-2 text-sm text-foreground">
            <input type="checkbox" checked={sendReceipt} onChange={(e) => setSendReceipt(e.target.checked)} />
            Email a receipt to the client
          </label>
          <p className="text-xs text-muted">Balance due: {formatCents(summary.balanceCents)}</p>
          <button type="button" className={BUTTON} disabled={busy} onClick={() => void recordPayment()}>
            {busy ? "Saving…" : "Record payment"}
          </button>
        </div>
      )}

      {section === "edit" && (
        <div className="space-y-3 border border-border p-4">
          <p className="text-xs text-muted">
            This invoice has payments or booked sessions, so only the due date and payment methods can change.
          </p>
          <div>
            <label htmlFor={`edit-due-${invoice.id}`} className={LABEL}>Due date</label>
            <input id={`edit-due-${invoice.id}`} type="date" value={editDue}
              onChange={(e) => setEditDue(e.target.value)} className={FIELD} />
          </div>
          <div className="flex flex-wrap gap-4 text-sm">
            {DIRECT_METHODS.filter((m) => setup.configuredMethods.includes(m)).map((m) => (
              <label key={m} className="flex items-center gap-2 text-foreground">
                <input
                  type="checkbox"
                  checked={editMethods.includes(m)}
                  onChange={() =>
                    setEditMethods(editMethods.includes(m) ? editMethods.filter((x) => x !== m) : [...editMethods, m])
                  }
                />
                {METHOD_LABELS[m]}
              </label>
            ))}
          </div>
          <button type="button" className={BUTTON} disabled={busy} onClick={() => void saveLimitedEdit()}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      )}

      {section === "history" && (
        <div className="space-y-2 border border-border p-4 text-sm">
          {invoice.invoice_payments.length === 0 ? (
            <p className="text-muted">No payments yet.</p>
          ) : (
            invoice.invoice_payments
              .slice()
              .sort((a, b) => a.received_on.localeCompare(b.received_on))
              .map((p) => (
                <div key={p.id} className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-foreground">
                    {formatCents(p.amount_cents)} · {METHOD_LABELS[p.method]} · {formatDateOnly(p.received_on)}
                    {p.note ? <span className="text-muted"> · {p.note}</span> : null}
                  </span>
                  {confirmUndo === p.id ? (
                    <span className="flex gap-3">
                      <button type="button" className="text-xs text-red-700 hover:underline" disabled={busy} onClick={() => void undo(p.id)}>
                        Confirm undo
                      </button>
                      <button type="button" className={LINK} onClick={() => setConfirmUndo(null)}>Cancel</button>
                    </span>
                  ) : (
                    <button type="button" className={LINK} onClick={() => setConfirmUndo(p.id)}>Undo</button>
                  )}
                </div>
              ))
          )}
          {invoice.invoice_reminders.length > 0 && (
            <div className="border-t border-border/60 pt-2 text-xs text-muted">
              {invoice.invoice_reminders
                .slice()
                .sort((a, b) => a.sent_at.localeCompare(b.sent_at))
                .map((r) => (
                  <p key={r.kind}>{REMINDER_LABELS[r.kind]} sent {formatBusinessDate(r.sent_at)}</p>
                ))}
            </div>
          )}
        </div>
      )}

      {notice && <p className="text-xs text-muted">{notice}</p>}
      {error && <p className="text-xs text-red-700">{error}</p>}
    </div>
  );
}
