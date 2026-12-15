"use client";

import { useMemo, useState } from "react";
import type { DirectoryClient } from "@/lib/clientDirectory";
import { formatBusinessDate } from "@/lib/format";

type SendState = "idle" | "confirming" | "sending" | "sent" | "error";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function NotifyClientPanel({
  slug,
  initialClientEmail,
  initialSentAt,
  directory,
}: {
  slug: string;
  initialClientEmail: string | null;
  initialSentAt: string | null;
  directory: DirectoryClient[];
}) {
  const [email, setEmail] = useState(initialClientEmail ?? "");
  const [nameQuery, setNameQuery] = useState("");
  const [sentAt, setSentAt] = useState(initialSentAt);
  const [state, setState] = useState<SendState>("idle");
  const [error, setError] = useState("");
  const [fallbackCreds, setFallbackCreds] = useState<{ password: string; pin: string } | null>(null);
  // Shown once after a successful send; only hashes are stored, so this
  // (plus the owner's email copy) is the only chance to see them.
  const [sentCreds, setSentCreds] = useState<{ password: string; pin: string; ownerCopySent: boolean } | null>(null);
  const [copied, setCopied] = useState(false);

  const matches = useMemo(() => {
    const q = nameQuery.trim().toLowerCase();
    if (!q) return [];
    return directory
      .filter((c) => c.name.toLowerCase().includes(q))
      .slice(0, 6);
  }, [nameQuery, directory]);

  const canSend = EMAIL_REGEX.test(email.trim());

  async function handleConfirmSend() {
    setState("sending");
    setError("");
    setFallbackCreds(null);
    setSentCreds(null);
    setCopied(false);

    try {
      const response = await fetch(`/api/admin/galleries/${slug}/send-ready-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientEmail: email.trim() }),
      });

      const data: {
        error?: string;
        sentAt?: string;
        password?: string;
        pin?: string;
        ownerCopySent?: boolean;
      } = await response.json();

      if (!response.ok) {
        setError(data.error ?? "Something went wrong.");
        if (data.password && data.pin) {
          setFallbackCreds({ password: data.password, pin: data.pin });
        }
        setState("error");
        return;
      }

      setSentAt(data.sentAt ?? new Date().toISOString());
      if (data.password && data.pin) {
        setSentCreds({ password: data.password, pin: data.pin, ownerCopySent: data.ownerCopySent === true });
      }
      setState("sent");
    } catch {
      setError("Something went wrong.");
      setState("error");
    }
  }

  return (
    <div className="mx-auto mt-16 max-w-xl border-t border-border pt-10">
      <h2 className="mb-4 text-center text-xs uppercase tracking-[0.3em] text-muted">
        Notify client
      </h2>

      <p className="mb-4 text-center text-sm text-muted">
        {sentAt ? `Last sent ${formatBusinessDate(sentAt)}` : "Not yet sent"}
      </p>

      <div className="relative mb-3">
        <label
          htmlFor="notify-client-search"
          className="mb-1 block text-xs uppercase tracking-[0.15em] text-muted"
        >
          Search clients
        </label>
        <input
          id="notify-client-search"
          type="text"
          value={nameQuery}
          onChange={(e) => setNameQuery(e.target.value)}
          placeholder="Search clients by name…"
          className="w-full border border-border bg-transparent px-4 py-2 text-sm text-foreground placeholder:text-muted"
        />
        {matches.length > 0 && (
          <div className="absolute z-10 mt-1 w-full border border-border bg-background">
            {matches.map((client) => (
              <button
                key={`${client.name}|${client.email}`}
                type="button"
                onClick={() => {
                  setEmail(client.email ?? "");
                  setNameQuery("");
                }}
                className="block w-full px-4 py-2 text-left text-sm text-foreground hover:bg-surface"
              >
                {client.name} — {client.email}
              </button>
            ))}
          </div>
        )}
      </div>

      <label
        htmlFor="notify-client-email"
        className="mb-1 block text-xs uppercase tracking-[0.15em] text-muted"
      >
        Client email
      </label>
      <input
        id="notify-client-email"
        type="email"
        value={email}
        onChange={(e) => {
          setEmail(e.target.value);
          if (state !== "idle" && state !== "confirming") setState("idle");
        }}
        placeholder="client@example.com"
        className="mb-4 w-full border border-border bg-transparent px-4 py-2 text-sm text-foreground placeholder:text-muted"
      />

      {state === "confirming" ? (
        <div className="space-y-3 text-center">
          <p className="text-sm text-muted">
            This emails new credentials to <strong>{email}</strong>. Any
            previously shared password/PIN will stop working. Send?
          </p>
          <div className="flex justify-center gap-4">
            <button
              type="button"
              onClick={() => setState("idle")}
              className="text-xs uppercase tracking-[0.2em] text-muted hover:text-foreground"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirmSend}
              className="border border-foreground px-6 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background"
            >
              Confirm &amp; Send
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={!canSend || state === "sending"}
          onClick={() => setState("confirming")}
          className="w-full border border-foreground px-6 py-3 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-foreground"
        >
          {state === "sending"
            ? "Sending…"
            : sentAt
              ? "Resend gallery-ready email"
              : "Send gallery-ready email"}
        </button>
      )}

      {state === "sent" && !sentCreds && (
        <p className="mt-3 text-center text-sm text-muted">Sent.</p>
      )}

      {state === "sent" && sentCreds && (
        <div className="mt-4 space-y-3 border border-border p-4 text-center text-sm">
          <p className="text-muted">Sent. These won&rsquo;t be shown again:</p>
          <p className="text-foreground">
            Password: <strong className="select-all">{sentCreds.password}</strong> — PIN:{" "}
            <strong className="select-all">{sentCreds.pin}</strong>
          </p>
          <p className={sentCreds.ownerCopySent ? "text-muted" : "text-red-600"}>
            {sentCreds.ownerCopySent
              ? "A copy was also emailed to you."
              : "Your email copy failed to send. Save these now."}
          </p>
          <div className="flex justify-center gap-4">
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(`Password: ${sentCreds.password}\nPIN: ${sentCreds.pin}`);
                  setCopied(true);
                } catch {
                  setCopied(false);
                }
              }}
              className="text-xs uppercase tracking-[0.2em] text-foreground underline underline-offset-4"
            >
              {copied ? "Copied" : "Copy"}
            </button>
            <button
              type="button"
              onClick={() => {
                setSentCreds(null);
                setCopied(false);
              }}
              className="text-xs uppercase tracking-[0.2em] text-muted hover:text-foreground"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {state === "error" && (
        <div className="mt-4 space-y-2 text-center text-sm">
          <p className="text-red-600">{error}</p>
          {fallbackCreds && (
            <p className="text-muted">
              Password: <strong>{fallbackCreds.password}</strong> — PIN:{" "}
              <strong>{fallbackCreds.pin}</strong>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
