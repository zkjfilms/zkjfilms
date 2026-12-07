import { formatDateOnly } from "@/lib/format";

export type DateWarnings = {
  date: string;
  warnings: { kind: string; message: string }[];
};

export default function ClashWarnings({
  warnings,
  pending,
  onConfirm,
  onDismiss,
}: {
  warnings: DateWarnings[];
  pending: boolean;
  onConfirm: () => void;
  onDismiss: () => void;
}) {
  return (
    <div className="space-y-3 border border-accent p-4">
      <p className="text-xs uppercase tracking-[0.15em] text-foreground">
        Heads up
      </p>
      <ul className="space-y-2 text-sm text-muted">
        {warnings.map((w) => (
          <li key={w.date}>
            <span className="text-foreground">{formatDateOnly(w.date)}</span>
            <ul className="list-disc pl-5">
              {w.warnings.map((m, i) => (
                <li key={i}>{m.message}</li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      <div className="flex gap-3">
        <button
          type="button"
          onClick={onConfirm}
          disabled={pending}
          className="border border-foreground px-6 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background disabled:cursor-not-allowed disabled:opacity-50"
        >
          {pending ? "Booking…" : "Book anyway"}
        </button>
        <button
          type="button"
          onClick={onDismiss}
          disabled={pending}
          className="text-xs uppercase tracking-[0.15em] text-muted transition-colors hover:text-foreground"
        >
          Change time
        </button>
      </div>
    </div>
  );
}
