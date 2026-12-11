"use client";

import { DIRECT_METHODS, METHOD_LABELS, VENMO_WARNING_CENTS, type DirectMethod, type InvoiceProvider } from "@/lib/directInvoices";
import type { PaymentSetup } from "@/lib/paymentSettings";

export type DirectFieldsState = { provider: InvoiceProvider; methods: DirectMethod[]; deposit: string; autoReminders: boolean };

const LABEL = "block text-xs uppercase tracking-[0.15em] text-muted";
const FIELD = "mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent";

export function initialDirectFields(setup: PaymentSetup): DirectFieldsState {
  return { provider: setup.defaultProvider, methods: [...setup.configuredMethods], deposit: "", autoReminders: true };
}

export default function DirectInvoiceFields({
  value,
  onChange,
  setup,
  totalCents,
  providerLocked = false,
}: {
  value: DirectFieldsState;
  onChange: (next: DirectFieldsState) => void;
  setup: PaymentSetup;
  totalCents: number;
  providerLocked?: boolean; // editing an existing invoice
}) {
  const set = (patch: Partial<DirectFieldsState>) => onChange({ ...value, ...patch });
  const directAvailable = setup.configuredMethods.length > 0;
  const toggle = (m: DirectMethod) =>
    set({ methods: value.methods.includes(m) ? value.methods.filter((x) => x !== m) : [...value.methods, m] });

  return (
    <fieldset className="space-y-4">
      <legend className={LABEL}>Payment</legend>
      {!providerLocked && (
        <div className="flex flex-wrap gap-6 text-sm text-foreground">
          <label className="flex items-center gap-2">
            <input type="radio" name="provider" checked={value.provider === "direct"} disabled={!directAvailable} onChange={() => set({ provider: "direct" })} />
            Direct (no fees)
            {!directAvailable && (
              <a href="/admin/payment-details" className="text-xs text-accent hover:underline">set up</a>
            )}
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="provider" checked={value.provider === "stripe"} onChange={() => set({ provider: "stripe" })} />
            Stripe (card, ~3% fee)
          </label>
        </div>
      )}
      {value.provider === "direct" && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-4 text-sm">
            {DIRECT_METHODS.map((m) => {
              const ready = setup.configuredMethods.includes(m);
              return (
                <label key={m} className={`flex items-center gap-2 ${ready ? "text-foreground" : "text-muted"}`}>
                  <input type="checkbox" checked={value.methods.includes(m)} disabled={!ready} onChange={() => toggle(m)} />
                  {METHOD_LABELS[m]}
                  {!ready && <a href="/admin/payment-details" className="text-xs text-accent hover:underline">set up</a>}
                </label>
              );
            })}
          </div>
          {value.methods.includes("venmo") && totalCents > VENMO_WARNING_CENTS && (
            <p className="text-xs text-amber-700">⚠ Venmo charges business profiles a fee to receive money. For an invoice this size, Zelle or bank transfer are free.</p>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="deposit" className={LABEL}>Deposit to reserve ($, optional)</label>
              <input id="deposit" type="number" min="0.01" step="0.01" value={value.deposit} onChange={(e) => set({ deposit: e.target.value })} className={FIELD} />
            </div>
            <label className="flex items-end gap-2 pb-2 text-sm text-foreground">
              <input type="checkbox" checked={value.autoReminders} onChange={(e) => set({ autoReminders: e.target.checked })} />
              Automatic reminders
            </label>
          </div>
        </div>
      )}
    </fieldset>
  );
}
