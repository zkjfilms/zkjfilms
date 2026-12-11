import { formatCents } from "@/lib/format";
import { METHOD_LABELS } from "@/lib/directInvoices";
import type { PaymentStatus } from "@/lib/adminBooking";

const BADGE =
  "inline-block border border-border px-2 py-0.5 text-[10px] uppercase tracking-[0.15em] text-muted";

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function PaymentBadge({
  payment,
  link = true,
}: {
  payment: PaymentStatus;
  // Set false when rendered inside another link (e.g. list rows).
  link?: boolean;
}) {
  if (payment.kind === "paid") {
    const parts = [
      payment.amountCents !== null ? `Paid ${formatCents(payment.amountCents)}` : "Paid",
    ];
    if (payment.method) {
      parts.push((METHOD_LABELS as Record<string, string>)[payment.method] ?? capitalize(payment.method));
    }
    if (payment.viaSeries) parts.push("(series)");
    return <span className={BADGE}>{parts.join(" · ")}</span>;
  }
  if (payment.kind === "invoiced") {
    const label = payment.viaSeries ? "Invoiced (series)" : "Invoiced";
    return link && payment.url ? (
      <a
        href={payment.url}
        target="_blank"
        rel="noopener noreferrer"
        className={`${BADGE} hover:text-foreground`}
      >
        {label}
      </a>
    ) : (
      <span className={BADGE}>{label}</span>
    );
  }
  return <span className={BADGE}>Free</span>;
}

export function AdminBadge() {
  return <span className={`${BADGE} text-accent`}>Admin</span>;
}

export function RepeatsBadge() {
  return <span className={BADGE}>Repeats</span>;
}
