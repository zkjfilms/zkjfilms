"use client";

import { useState } from "react";

export default function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      data-print-hide
      aria-label={`Copy ${label}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          /* clipboard blocked — the value is still visible to copy by hand */
        }
      }}
      className="ml-3 text-xs text-muted underline-offset-4 hover:text-foreground hover:underline"
    >
      {copied ? "Copied" : "Copy"}
    </button>
  );
}
