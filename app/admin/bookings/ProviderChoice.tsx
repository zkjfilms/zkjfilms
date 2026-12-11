"use client";

import type { InvoiceProvider } from "@/lib/directInvoices";
import type { PaymentSetup } from "@/lib/paymentSettings";

// Stripe vs Direct radio pair shared by the new-booking form and the
// booking detail's "Send invoice".
export default function ProviderChoice({
  value,
  onChange,
  setup,
  name,
}: {
  value: InvoiceProvider;
  onChange: (next: InvoiceProvider) => void;
  setup: PaymentSetup;
  name: string;
}) {
  const directAvailable = setup.configuredMethods.length > 0;
  return (
    <div className="flex flex-wrap gap-6 text-sm text-foreground">
      <label className={`flex items-center gap-2 ${directAvailable ? "" : "text-muted"}`}>
        <input
          type="radio"
          name={name}
          checked={value === "direct"}
          disabled={!directAvailable}
          onChange={() => onChange("direct")}
        />
        Direct (no fees)
        {!directAvailable && (
          <a href="/admin/payment-details" className="text-xs text-accent hover:underline">
            set up
          </a>
        )}
      </label>
      <label className="flex items-center gap-2">
        <input type="radio" name={name} checked={value === "stripe"} onChange={() => onChange("stripe")} />
        Stripe (card, ~3% fee)
      </label>
    </div>
  );
}
