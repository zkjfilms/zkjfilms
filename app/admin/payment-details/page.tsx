import type { Metadata } from "next";
import { requireAdmin } from "@/lib/adminAccess";
import { getPaymentSettings } from "@/lib/paymentSettingsStore";
import type { PaymentSettings } from "@/lib/paymentSettings";
import PaymentDetailsForm from "./PaymentDetailsForm";

export function generateMetadata(): Metadata {
  return { title: "Admin — Payment details" };
}

export default async function PaymentDetailsPage() {
  if (!(await requireAdmin())) return null;
  let settings: PaymentSettings | null = null;
  try {
    settings = await getPaymentSettings();
  } catch (err) {
    console.error("payment settings load failed:", err);
  }
  return (
    <div className="mx-auto w-full max-w-2xl px-6 py-16 sm:px-10">
      <div className="mb-10">
        <p className="mb-3 text-xs uppercase tracking-[0.3em] text-muted">Admin</p>
        <h1 className="font-serif text-4xl italic text-foreground">Payment details</h1>
        <p className="mt-4 text-sm text-muted">
          How clients pay a Direct invoice. Bank numbers only appear on the client&apos;s private invoice page — never in email.
        </p>
      </div>
      {settings ? <PaymentDetailsForm initial={settings} /> : <p className="text-red-700">Couldn&apos;t load payment details. Refresh to try again.</p>}
    </div>
  );
}
