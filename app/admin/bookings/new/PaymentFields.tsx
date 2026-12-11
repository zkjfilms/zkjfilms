import type { PaymentMethod } from "@/lib/adminBooking";
import { RECORD_METHODS, METHOD_LABELS, type InvoiceProvider } from "@/lib/directInvoices";
import type { PaymentSetup } from "@/lib/paymentSettings";
import ProviderChoice from "../ProviderChoice";

export type PaymentKind = "free" | "paid" | "invoice";
export type PaymentState = {
  kind: PaymentKind;
  amount: string;
  method: PaymentMethod;
  dueDate: string;
  provider: InvoiceProvider;
};

const LABEL = "block text-xs uppercase tracking-[0.15em] text-muted";
const FIELD =
  "mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent";

const OPTIONS: { value: PaymentKind; label: string }[] = [
  { value: "free", label: "Free" },
  { value: "paid", label: "Already paid" },
  { value: "invoice", label: "Send invoice" },
];

export default function PaymentFields({
  value,
  onChange,
  invoiceDisabledReason = null,
  setup,
}: {
  value: PaymentState;
  onChange: (next: PaymentState) => void;
  // Set when an invoice can't be sent (no client email); greys the option out.
  invoiceDisabledReason?: string | null;
  setup: PaymentSetup;
}) {
  const set = (patch: Partial<PaymentState>) => onChange({ ...value, ...patch });
  return (
    <fieldset>
      <legend className={LABEL}>Payment</legend>
      <div className="mt-2 flex flex-wrap gap-6">
        {OPTIONS.map((o) => {
          const disabled = o.value === "invoice" && invoiceDisabledReason !== null;
          return (
            <label
              key={o.value}
              className={`flex items-center gap-2 text-sm ${disabled ? "text-muted" : "text-foreground"}`}
            >
              <input
                type="radio"
                name="payment"
                checked={value.kind === o.value}
                disabled={disabled}
                onChange={() => set({ kind: o.value })}
              />
              {o.label}
              {disabled && <span className="text-xs">({invoiceDisabledReason})</span>}
            </label>
          );
        })}
      </div>
      {value.kind !== "free" && (
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="pay-amount" className={LABEL}>
              Amount ($)
            </label>
            <input
              id="pay-amount"
              type="number"
              min="0.01"
              step="0.01"
              value={value.amount}
              onChange={(e) => set({ amount: e.target.value })}
              required
              className={FIELD}
            />
          </div>
          {value.kind === "paid" ? (
            <div>
              <label htmlFor="pay-method" className={LABEL}>
                Method
              </label>
              <select
                id="pay-method"
                value={value.method}
                onChange={(e) => set({ method: e.target.value as PaymentMethod })}
                className={FIELD}
              >
                {RECORD_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {METHOD_LABELS[m]}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <label htmlFor="pay-due" className={LABEL}>
                Due date (optional)
              </label>
              <input
                id="pay-due"
                type="date"
                value={value.dueDate}
                onChange={(e) => set({ dueDate: e.target.value })}
                className={FIELD}
              />
            </div>
          )}
        </div>
      )}
      {value.kind === "invoice" && (
        <div className="mt-4">
          <ProviderChoice
            name="booking-invoice-provider"
            value={value.provider}
            onChange={(provider) => set({ provider })}
            setup={setup}
          />
        </div>
      )}
    </fieldset>
  );
}
