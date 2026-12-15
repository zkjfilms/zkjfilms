import { formatBusinessDateTime } from "@/lib/format";
import type { HistoryItem } from "@/lib/admin/history";

const ACTOR_LABEL: Record<HistoryItem["actor"], string> = { client: "Client", admin: "You", system: "Site" };

// Booking / gallery history: what happened, who did it, and every email.
export default function HistoryPanel({ items, title = "History" }: { items: HistoryItem[]; title?: string }) {
  return (
    <section className="mt-12 border-t border-border pt-8">
      <p className="text-xs uppercase tracking-[0.2em] text-muted">{title}</p>
      {items.length === 0 ? (
        <p className="mt-3 text-sm text-muted">Nothing recorded yet. History starts from December 15, 2026.</p>
      ) : (
        <ul className="mt-3 space-y-2 text-sm">
          {items.map((item) => (
            <li key={item.id} className="flex flex-col gap-0.5 sm:flex-row sm:gap-4">
              <span className="shrink-0 text-xs text-muted sm:w-44">{formatBusinessDateTime(item.at)}</span>
              <span className="shrink-0 text-xs uppercase tracking-[0.1em] text-muted sm:w-12">{ACTOR_LABEL[item.actor]}</span>
              <span className={item.failed ? "text-red-700" : "text-foreground"}>
                {item.text}
                {item.failed && item.error && <span className="block text-xs text-red-700">{item.error}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
