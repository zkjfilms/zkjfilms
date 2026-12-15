"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

// Small admin action: POST/PATCH an endpoint, show the result, refresh.
export default function ActionButton({
  endpoint,
  method = "POST",
  label,
  pendingLabel = "Sending…",
  doneLabel = "Sent.",
  confirmText,
  className = "text-xs uppercase tracking-[0.15em] text-accent underline underline-offset-4 disabled:opacity-50",
}: {
  endpoint: string;
  method?: "POST" | "PATCH";
  label: string;
  pendingLabel?: string;
  doneLabel?: string;
  confirmText?: string;
  className?: string;
}) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "confirming" | "pending" | "done">("idle");
  const [error, setError] = useState("");

  async function run() {
    setState("pending");
    setError("");
    try {
      const res = await fetch(endpoint, { method });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Something went wrong.");
        setState("idle");
        return;
      }
      setState("done");
      router.refresh();
    } catch {
      setError("Something went wrong.");
      setState("idle");
    }
  }

  if (state === "done") return <span className="text-xs text-muted">{doneLabel}</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-3">
      {state === "confirming" ? (
        <>
          <span className="text-xs text-muted">{confirmText}</span>
          <button type="button" onClick={() => void run()} className={className}>
            Yes
          </button>
          <button type="button" onClick={() => setState("idle")} className="text-xs text-muted hover:text-foreground">
            Cancel
          </button>
        </>
      ) : (
        <button
          type="button"
          disabled={state === "pending"}
          onClick={() => (confirmText ? setState("confirming") : void run())}
          className={className}
        >
          {state === "pending" ? pendingLabel : label}
        </button>
      )}
      {error && <span className="text-xs text-red-700">{error}</span>}
    </span>
  );
}
