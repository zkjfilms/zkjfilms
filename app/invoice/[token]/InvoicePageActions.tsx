"use client";

import { useState, type FormEvent } from "react";
import { METHOD_LABELS, type DirectMethod } from "@/lib/directInvoices";

const FIELD = "mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent";
const LABEL = "block text-xs uppercase tracking-[0.15em] text-muted";

export function PrintButton() {
  return (
    <button type="button" data-print-hide onClick={() => window.print()} className="text-xs text-muted underline-offset-4 hover:text-foreground hover:underline">
      Save as PDF / print
    </button>
  );
}

export function ReportPaymentForm({ token, methods, alreadyReported }: { token: string; methods: DirectMethod[]; alreadyReported: boolean }) {
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<DirectMethod>(methods[0]);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [website, setWebsite] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">(alreadyReported ? "done" : "idle");
  const [error, setError] = useState("");

  if (state === "done") {
    return <p data-print-hide className="text-sm text-foreground">Payment reported — we&apos;ll confirm as soon as it arrives.</p>;
  }
  if (!open) {
    return (
      <button type="button" data-print-hide onClick={() => setOpen(true)} className="border border-foreground px-6 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background">
        I&apos;ve sent payment
      </button>
    );
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const amountCents = amount.trim() ? Math.round(Number(amount) * 100) : null;
    if (amountCents !== null && (!Number.isFinite(amountCents) || amountCents <= 0)) {
      setError("Enter a valid amount, or leave it blank.");
      return;
    }
    setState("sending");
    setError("");
    try {
      const res = await fetch(`/api/invoice/${token}/report`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method, amountCents, note, website }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Something went wrong. Please try again.");
        setState("error");
        return;
      }
      setState("done");
    } catch {
      setError("Something went wrong. Please try again.");
      setState("error");
    }
  }

  return (
    <form onSubmit={submit} data-print-hide className="space-y-4 border border-border p-6">
      <div>
        <label htmlFor="report-method" className={LABEL}>How did you pay?</label>
        <select id="report-method" value={method} onChange={(e) => setMethod(e.target.value as DirectMethod)} className={FIELD}>
          {methods.map((m) => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="report-amount" className={LABEL}>Amount ($, optional)</label>
        <input id="report-amount" type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className={FIELD} />
      </div>
      <div>
        <label htmlFor="report-note" className={LABEL}>Note (optional)</label>
        <textarea id="report-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className={FIELD} />
      </div>
      {/* Honeypot: hidden from people, filled in by bots. */}
      <input type="text" name="website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} className="hidden" aria-hidden="true" />
      {error && <p className="text-sm text-red-700">{error}</p>}
      <button type="submit" disabled={state === "sending"} className="border border-foreground px-6 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background">
        {state === "sending" ? "Sending…" : "Let us know"}
      </button>
    </form>
  );
}
