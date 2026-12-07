// Plain presentational component, no hooks — shared between the Server
// Component (page.tsx, for a fresh page load after signing) and the client
// forms (for the immediate post-submit transition), so both paths render
// identically.

import { BUSINESS_TIME_ZONE } from "@/lib/scheduling";

export default function SignedView({
  contractText,
  clientName,
  signerName,
  signedAt,
  summary,
}: {
  contractText: string;
  clientName: string;
  signerName: string;
  signedAt: string;
  summary?: { groupLabel: string; selected: string[] }[];
}) {
  const text = summary ? contractText.replace(/\{\{field:[a-z0-9_]+\}\}/g, "") : contractText;
  return (
    <div className="mx-auto w-full max-w-3xl px-6 py-16 sm:px-10">
      <div className="mb-8 border border-accent/40 bg-surface p-5">
        <p className="text-xs uppercase tracking-[0.15em] text-muted">
          Signed
        </p>
        <p className="mt-2 text-sm text-foreground">
          Signed by <strong>{signerName}</strong> on{" "}
          {new Date(signedAt).toLocaleString("en-US", {
            dateStyle: "long",
            timeStyle: "short",
            timeZone: BUSINESS_TIME_ZONE,
            timeZoneName: "short",
          })}
        </p>
        <p className="mt-1 text-xs text-muted">Contract for {clientName}</p>
        {summary && <p className="mt-1 text-xs text-muted">A signed copy has been emailed to you.</p>}
      </div>

      {summary && summary.length > 0 && (
        <div className="mb-6 border border-border p-5">
          <h2 className="text-xs uppercase tracking-[0.15em] text-muted">Your choices</h2>
          <ul className="mt-3 space-y-3 text-sm text-foreground">
            {summary.map((s) => (
              <li key={s.groupLabel}>
                <p className="font-medium">{s.groupLabel}</p>
                <p className="text-muted">{s.selected.length ? s.selected.join("; ") : "None selected"}</p>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="whitespace-pre-wrap border border-border p-6 text-sm leading-relaxed text-foreground">
        {text}
      </div>
    </div>
  );
}
