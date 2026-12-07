"use client";

import { useEffect } from "react";
import SchedulingLimitsForm from "./SchedulingLimitsForm";

// Booking limits pop-up (notice, how far ahead, daily cap, start-time
// interval). Open hours live on the page itself now. Fully
// prop-controlled (`open`/`onClose`) so the parent page owns when it's
// shown.
export default function AvailabilityEditor({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 px-4 py-10 sm:py-16"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Booking limits"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl border border-border bg-background p-6 sm:p-10"
      >
        <div className="mb-8 flex items-start justify-between">
          <h2 className="font-serif text-2xl italic text-foreground">Booking limits</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-2xl leading-none text-muted transition-colors hover:text-foreground"
          >
            &times;
          </button>
        </div>
        <SchedulingLimitsForm />
      </div>
    </div>
  );
}
