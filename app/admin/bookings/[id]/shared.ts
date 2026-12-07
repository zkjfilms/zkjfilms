export type TypeOption = {
  id: string;
  name: string;
  duration_minutes: number;
  price_cents: number | null;
  active: boolean;
};

export type DetailBooking = {
  id: string;
  client_name: string;
  client_email: string | null;
  client_phone: string | null;
  notes: string | null;
  internal_notes: string | null;
  appointment_type_id: string;
  start_time: string;
  end_time: string;
  status: string;
  source: string;
  series_id: string | null;
  payment_intent_id: string | null;
  amount_paid_cents: number | null;
  payment_method: string | null;
  created_at: string;
  canceled_at: string | null;
};

export const LABEL = "block text-xs uppercase tracking-[0.15em] text-muted";
export const FIELD =
  "mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent";
export const BUTTON =
  "border border-foreground px-6 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background disabled:cursor-not-allowed disabled:opacity-50";
export const LINK_BUTTON =
  "text-xs uppercase tracking-[0.15em] text-muted transition-colors hover:text-foreground disabled:opacity-50";

export function centsToDollars(cents: number | null | undefined): string {
  return cents ? (cents / 100).toFixed(2) : "";
}

export function dollarsToCents(v: string): number {
  return Math.round(parseFloat(v) * 100);
}
