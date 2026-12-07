"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export type LeadReleaseStatus = {
  id: string;
  signed: boolean;
  /** Pre-formatted, business-local. */
  sentOn: string | null;
  signedOn: string | null;
  booked: boolean;
};

const LINK_BUTTON =
  "text-left text-xs text-muted underline-offset-4 transition-colors hover:text-foreground hover:underline disabled:opacity-50";

/** Send the model release to a lead before they book, and show where it stands. */
export default function LeadRelease({
  leadId,
  email,
  release,
  signUrl,
}: {
  leadId: string;
  email: string;
  release: LeadReleaseStatus | null;
  signUrl: string | null;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [copied, setCopied] = useState(false);

  async function send() {
    setPending(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/leads/${leadId}/release`, { method: "POST" });
      const data: { error?: string; resent?: boolean } = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: "error", text: data.error ?? "Failed to send the release." });
      } else {
        setNotice({ kind: "ok", text: data.resent ? "Release resent." : "Release sent." });
      }
      router.refresh();
    } catch {
      setNotice({ kind: "error", text: "Failed to send the release." });
    } finally {
      setPending(false);
      setConfirming(false);
    }
  }

  async function copyLink() {
    if (!signUrl) return;
    try {
      await navigator.clipboard.writeText(signUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setNotice({ kind: "error", text: `Copy this link: ${signUrl}` });
    }
  }

  let status: string | null = null;
  if (release?.signed) status = `Release signed ${release.signedOn ?? ""}${release.booked ? " · on booking" : ""}`;
  else if (release) status = release.sentOn ? `Release sent ${release.sentOn} · not signed yet` : "Release created · not sent";

  return (
    <div className="flex flex-col gap-1 border-t border-border/60 pt-2">
      {status && <p className={`text-xs ${release?.signed ? "text-accent" : "text-muted"}`}>{status}</p>}

      {release?.signed ? (
        <a href={`/api/admin/contracts/${release.id}/pdf`} className={LINK_BUTTON}>
          Download signed PDF
        </a>
      ) : confirming ? (
        <div className="flex flex-col gap-1 text-xs">
          <span className="text-foreground">Send the model release to {email}?</span>
          <span className="flex gap-3">
            <button type="button" onClick={() => void send()} disabled={pending} className="text-accent underline-offset-4 hover:underline disabled:opacity-50">
              {pending ? "Sending…" : "Send"}
            </button>
            <button type="button" onClick={() => setConfirming(false)} disabled={pending} className={LINK_BUTTON}>
              Cancel
            </button>
          </span>
        </div>
      ) : (
        <span className="flex flex-wrap gap-x-3 gap-y-1">
          <button type="button" onClick={() => setConfirming(true)} disabled={pending} className={LINK_BUTTON}>
            {release ? "Resend model release" : "Send model release"}
          </button>
          {release && signUrl && (
            <button type="button" onClick={() => void copyLink()} className={LINK_BUTTON}>
              {copied ? "Copied" : "Copy signing link"}
            </button>
          )}
        </span>
      )}

      {notice && (
        <p role={notice.kind === "error" ? "alert" : "status"} className={`text-xs ${notice.kind === "error" ? "text-red-700" : "text-muted"}`}>
          {notice.text}
        </p>
      )}
    </div>
  );
}
