"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { maskAccount, type PaymentSettings } from "@/lib/paymentSettings";

const LABEL = "block text-xs uppercase tracking-[0.15em] text-muted";
const FIELD = "mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent";
const H2 = "mb-4 text-xs uppercase tracking-[0.3em] text-muted";

type Form = Record<keyof PaymentSettings, string>;

function toForm(s: PaymentSettings): Form {
  return Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v ?? ""])) as Form;
}

export default function PaymentDetailsForm({ initial }: { initial: PaymentSettings }) {
  const router = useRouter();
  const [form, setForm] = useState<Form>(toForm(initial));
  const [revealAccount, setRevealAccount] = useState(!initial.accountNumber);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [error, setError] = useState("");
  const set = (key: keyof PaymentSettings) => (e: { target: { value: string } }) => {
    setForm((f) => ({ ...f, [key]: e.target.value }));
    setStatus("idle");
  };

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setStatus("saving");
    setError("");
    try {
      const res = await fetch("/api/admin/payment-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Something went wrong. Please try again.");
        setStatus("error");
        return;
      }
      setStatus("saved");
      router.refresh();
    } catch {
      setError("Something went wrong. Please try again.");
      setStatus("error");
    }
  }

  const field = (key: keyof PaymentSettings, label: string, props: Record<string, unknown> = {}) => (
    <div>
      <label htmlFor={key} className={LABEL}>{label}</label>
      <input id={key} type="text" value={form[key]} onChange={set(key)} className={FIELD} {...props} />
    </div>
  );

  return (
    <form onSubmit={handleSubmit} className="space-y-10">
      <section className="space-y-4">
        <h2 className={H2}>Zelle</h2>
        {field("zelleContact", "Zelle email or phone")}
        <p className="text-xs text-muted">Free, and usually instant for clients with a US bank — the best choice for large invoices.</p>
      </section>

      <section className="space-y-4">
        <h2 className={H2}>Venmo</h2>
        {field("venmoHandle", "Venmo handle", { placeholder: "@your-name" })}
        <p className="text-xs text-muted">
          Venmo&apos;s terms don&apos;t allow business payments to a personal profile, and business profiles charge a fee to receive money.
          Prefer Zelle or bank transfer for big invoices.
        </p>
      </section>

      <section className="space-y-4">
        <h2 className={H2}>Check</h2>
        {field("checkPayableTo", "Make checks payable to")}
        <div>
          <label htmlFor="checkMailAddress" className={LABEL}>Mail checks to</label>
          <textarea id="checkMailAddress" rows={2} value={form.checkMailAddress} onChange={set("checkMailAddress")} className={FIELD} />
        </div>
      </section>

      <section className="space-y-4">
        <h2 className={H2}>Bank transfer (ACH / wire)</h2>
        {field("bankName", "Bank name")}
        {field("bankAccountName", "Name on the account")}
        {field("routingNumber", "Routing number", { inputMode: "numeric", autoComplete: "off" })}
        <div>
          <label htmlFor="accountNumber" className={LABEL}>Account number</label>
          {revealAccount ? (
            <input id="accountNumber" type="text" inputMode="numeric" autoComplete="off" value={form.accountNumber} onChange={set("accountNumber")} className={FIELD} />
          ) : (
            <p className="mt-2 flex items-center gap-4 py-2 text-foreground">
              {maskAccount(form.accountNumber)}
              <button type="button" onClick={() => setRevealAccount(true)} className="text-xs text-muted underline-offset-4 hover:text-foreground hover:underline">
                Show / change
              </button>
            </p>
          )}
        </div>
        <div>
          <label htmlFor="accountType" className={LABEL}>Account type</label>
          <select id="accountType" value={form.accountType} onChange={set("accountType")} className={FIELD}>
            <option value="">—</option>
            <option value="checking">Checking</option>
            <option value="savings">Savings</option>
          </select>
        </div>
      </section>

      <section className="space-y-4">
        <h2 className={H2}>Other</h2>
        <div>
          <label htmlFor="extraInstructions" className={LABEL}>Extra instructions on the invoice page (optional)</label>
          <textarea id="extraInstructions" rows={3} maxLength={500} value={form.extraInstructions} onChange={set("extraInstructions")} className={FIELD} />
        </div>
        <div>
          <label htmlFor="defaultInvoiceProvider" className={LABEL}>New invoices default to</label>
          <select id="defaultInvoiceProvider" value={form.defaultInvoiceProvider} onChange={set("defaultInvoiceProvider")} className={FIELD}>
            <option value="">Automatic (Direct once a method is set up)</option>
            <option value="direct">Direct (no fees)</option>
            <option value="stripe">Stripe (card)</option>
          </select>
        </div>
      </section>

      {error && <p className="text-sm text-red-700">{error}</p>}
      <button
        type="submit"
        disabled={status === "saving"}
        className="border border-foreground px-6 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background"
      >
        {status === "saving" ? "Saving…" : status === "saved" ? "Saved" : "Save"}
      </button>
    </form>
  );
}
