"use client";

import { useState } from "react";
import { capitalizeName } from "@/lib/names";
import { useRouter } from "next/navigation";
import { BUSINESS_TIME_ZONE } from "@/lib/scheduling";
import { BUTTON, FIELD, LABEL, LINK_BUTTON } from "./shared";
import type { AgreementGroup } from "@/lib/releaseProgress";

export type PanelDocument = {
  id: string;
  signerRole: "primary" | "partner";
  clientName: string;
  clientEmail: string | null;
  signed: boolean;
  signedAt: string | null;
  voidedAt: string | null;
  emailSentAt: string | null;
  createdAt: string;
  summary: { groupLabel: string; selected: string[] }[] | null;
};

const stamp = (iso: string) =>
  new Date(iso).toLocaleString("en-US", {
    timeZone: BUSINESS_TIME_ZONE,
    dateStyle: "medium",
    timeStyle: "short",
  });

function statusText(d: PanelDocument): string {
  if (d.signed) return d.signedAt ? `Signed ${stamp(d.signedAt)}` : "Signed";
  if (d.emailSentAt) return `Sent ${stamp(d.emailSentAt)}`;
  return "Not sent";
}

type Notice = { kind: "ok" | "error"; text: string } | null;

function DocumentRowView({
  doc,
  signUrl,
  canAct,
  onNotice,
}: {
  doc: PanelDocument;
  signUrl: string;
  canAct: boolean;
  onNotice: (n: Notice) => void;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState<null | "resend" | "void">(null);
  const isPartner = doc.signerRole === "partner";
  const voided = Boolean(doc.voidedAt);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(signUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copy this signing link", signUrl);
    }
  }

  async function send() {
    setPending(true);
    onNotice(null);
    try {
      const res = await fetch(`/api/admin/contracts/${doc.id}/send-email`, { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onNotice({ kind: "error", text: data.error ?? "Couldn't send. Please try again." });
        return;
      }
      onNotice({ kind: "ok", text: `Model release emailed to ${doc.clientName}.` });
      router.refresh();
    } catch {
      onNotice({ kind: "error", text: "Couldn't send. Please try again." });
    } finally {
      setPending(false);
    }
  }

  async function voidDoc(resend: boolean) {
    setPending(true);
    onNotice(null);
    setConfirming(null);
    try {
      const res = await fetch(`/api/admin/contracts/${doc.id}/void`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resend }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onNotice({ kind: "error", text: data.error ?? "Couldn't void. Please try again." });
        return;
      }
      if (data.resendError) {
        onNotice({
          kind: "error",
          text: `The old copy was voided, but a new one was NOT created: ${data.resendError} Use "Send model release" to create a new copy.`,
        });
      } else if (resend) {
        onNotice({
          kind: "ok",
          text: data.emailed ? "Old copy voided and a new one was emailed." : "Old copy voided and a new one was created (not emailed — copy its signing link).",
        });
      } else {
        onNotice({ kind: "ok", text: "Copy voided." });
      }
      router.refresh();
    } catch {
      onNotice({ kind: "error", text: "Couldn't void. Please try again." });
    } finally {
      setPending(false);
    }
  }

  return (
    <li className="space-y-2 border border-border p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-foreground">{doc.clientName}</span>
        {isPartner && (
          <span className="border border-border px-2 py-0.5 text-[10px] uppercase tracking-[0.15em] text-muted">
            Partner
          </span>
        )}
        <span className={doc.signed && !voided ? "text-accent" : "text-muted"}>
          {voided ? `Voided ${stamp(doc.voidedAt!)}` : statusText(doc)}
        </span>
        {doc.clientEmail && <span className="text-xs text-muted">{doc.clientEmail}</span>}
      </div>

      {doc.signed && doc.summary && (
        <ul className="space-y-1 text-xs text-muted">
          {doc.summary.map((g) => (
            <li key={g.groupLabel}>
              {g.groupLabel}: {g.selected.length > 0 ? g.selected.join(", ") : "none"}
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        {doc.signed && (
          <a
            href={`/api/admin/contracts/${doc.id}/pdf`}
            className="text-xs uppercase tracking-[0.15em] text-accent hover:underline"
          >
            Download PDF
          </a>
        )}
        {!voided && !doc.signed && (
          <button type="button" onClick={() => void copyLink()} className={LINK_BUTTON}>
            {copied ? "Copied" : "Copy signing link"}
          </button>
        )}
        {canAct && !voided && !doc.signed && doc.clientEmail && (
          <button type="button" onClick={() => void send()} disabled={pending} className={LINK_BUTTON}>
            {pending ? "Working…" : doc.emailSentAt ? "Resend" : "Send"}
          </button>
        )}
        {canAct && !voided && confirming === null && (
          <>
            <button type="button" onClick={() => setConfirming("resend")} disabled={pending} className={LINK_BUTTON}>
              Void &amp; resend
            </button>
            {isPartner && (
              <button type="button" onClick={() => setConfirming("void")} disabled={pending} className={LINK_BUTTON}>
                Void only
              </button>
            )}
          </>
        )}
      </div>

      {confirming && (
        <div className="space-y-2 border border-border/60 p-3">
          <p className="text-foreground">
            {confirming === "resend" ? "Void this copy and send a new one?" : "Void this copy? No new one will be sent."}
          </p>
          <div className="flex gap-4">
            <button
              type="button"
              disabled={pending}
              onClick={() => void voidDoc(confirming === "resend")}
              className={BUTTON}
            >
              {pending ? "Working…" : confirming === "resend" ? "Void & send new" : "Void"}
            </button>
            <button type="button" onClick={() => setConfirming(null)} className={LINK_BUTTON}>
              Never mind
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

function AgreementView({ groups }: { groups: AgreementGroup[] }) {
  return (
    <div className="space-y-3 border border-border p-4">
      <div>
        <p className="text-sm text-foreground">Both agreed to</p>
        <p className="text-xs text-muted">Shoot only what everyone signed for. Anything below in red, someone didn&apos;t agree to.</p>
      </div>
      <ul className="space-y-2 text-sm">
        {groups.map((g) => (
          <li key={g.groupLabel}>
            <p className="text-xs uppercase tracking-[0.15em] text-muted">{g.groupLabel}</p>
            <p className="text-foreground">
              {g.agreed.length > 0
                ? g.agreed.join(", ")
                : g.notAgreed.length === 0
                  ? "None"
                  : g.kind === "single"
                  ? "They chose differently — go with the most private choice"
                  : "Nothing in common"}
            </p>
            {g.notAgreed.map((n) => (
              <p key={n.label} className="text-xs text-red-700">
                Not agreed by both: {n.label} (only {n.chosenBy.join(", ")})
              </p>
            ))}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function DocumentPanel({
  bookingId,
  documents,
  typeHasDocument,
  bookingActive,
  signBaseUrl,
  hasEmail,
  couples,
  progress,
  agreement,
  partnerPrefill,
}: {
  bookingId: string;
  documents: PanelDocument[];
  typeHasDocument: boolean;
  bookingActive: boolean;
  signBaseUrl: string;
  hasEmail: boolean;
  couples: boolean;
  progress: { label: string; complete: boolean } | null;
  agreement: AgreementGroup[] | null;
  partnerPrefill: { name: string; email: string };
}) {
  const router = useRouter();
  const [notice, setNotice] = useState<Notice>(null);
  const [showVoided, setShowVoided] = useState(false);
  const [adding, setAdding] = useState(false);
  const [partnerName, setPartnerName] = useState(partnerPrefill.name);
  const [partnerEmail, setPartnerEmail] = useState(partnerPrefill.email);
  const [pending, setPending] = useState(false);

  const active = documents.filter((d) => !d.voidedAt);
  const voided = documents.filter((d) => d.voidedAt);
  const primaries = active.filter((d) => d.signerRole === "primary");
  const partners = active.filter((d) => d.signerRole === "partner");
  const ordered = [...primaries, ...partners];
  const hasActivePrimary = primaries.length > 0;
  const canAct = bookingActive;

  async function createPrimary() {
    setPending(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/bookings/${bookingId}/documents`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "send" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: "error", text: data.error ?? "Couldn't send. Please try again." });
        return;
      }
      setNotice({
        kind: "ok",
        text: data.emailed ? "Model release emailed." : "Created — copy the signing link below.",
      });
      router.refresh();
    } catch {
      setNotice({ kind: "error", text: "Couldn't send. Please try again." });
    } finally {
      setPending(false);
    }
  }

  async function addPartner() {
    if (!partnerName.trim()) {
      setNotice({ kind: "error", text: "Enter the partner's name." });
      return;
    }
    setPending(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/bookings/${bookingId}/documents`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "partner", name: partnerName.trim(), email: partnerEmail.trim() || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNotice({ kind: "error", text: data.error ?? "Couldn't add the partner. Please try again." });
        return;
      }
      setNotice({
        kind: "ok",
        text: data.emailed ? "Partner release emailed." : "Partner release created (not emailed) — copy its signing link.",
      });
      setAdding(false);
      setPartnerName("");
      setPartnerEmail("");
      router.refresh();
    } catch {
      setNotice({ kind: "error", text: "Couldn't add the partner. Please try again." });
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className={LABEL}>{couples ? "Model releases (couples)" : "Model release"}</p>
        {progress && (
          <p className={`text-xs uppercase tracking-[0.15em] ${progress.complete ? "text-muted" : "text-red-700"}`}>
            {progress.label}
          </p>
        )}
      </div>
      {couples && !partners.length && (
        <p className="text-sm text-red-700">
          Couples session: add the partner so they can sign their own copy. The release doesn&apos;t count until both
          have signed.
        </p>
      )}

      {ordered.length === 0 && (
        <p className="text-sm text-muted">
          Nothing sent yet.{!hasEmail && " With no client email, create the signing link and copy it to the client."}
        </p>
      )}

      {ordered.length > 0 && (
        <ul className="space-y-3">
          {ordered.map((d) => (
            <DocumentRowView
              key={d.id}
              doc={d}
              signUrl={`${signBaseUrl}/sign/${d.id}`}
              canAct={canAct}
              onNotice={setNotice}
            />
          ))}
        </ul>
      )}

      {agreement && <AgreementView groups={agreement} />}

      {notice && (
        <p
          className={`text-sm ${notice.kind === "error" ? "font-medium text-red-700" : "text-muted"}`}
          role={notice.kind === "error" ? "alert" : "status"}
        >
          {notice.text}
        </p>
      )}

      {canAct && (
        <div className="flex flex-wrap items-center gap-6">
          {typeHasDocument && !hasActivePrimary && (
            <button type="button" onClick={() => void createPrimary()} disabled={pending} className={BUTTON}>
              {pending ? "Working…" : hasEmail ? "Send model release" : "Create signing link"}
            </button>
          )}
          {!adding && (typeHasDocument || documents.length > 0) && (
            <button type="button" onClick={() => setAdding(true)} className={LINK_BUTTON}>
              Add partner
            </button>
          )}
        </div>
      )}

      {canAct && adding && (
        <div className="space-y-3 border border-border p-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="partner-name" className={LABEL}>
                Partner&apos;s name
              </label>
              <input
                id="partner-name"
                value={partnerName}
                onChange={(e) => setPartnerName(e.target.value)}
                onBlur={() => setPartnerName((n) => capitalizeName(n))}
                autoCapitalize="words"
                className={FIELD}
              />
            </div>
            <div>
              <label htmlFor="partner-email" className={LABEL}>
                Partner&apos;s email (optional)
              </label>
              <input
                id="partner-email"
                type="email"
                value={partnerEmail}
                onChange={(e) => setPartnerEmail(e.target.value)}
                className={FIELD}
              />
            </div>
          </div>
          <div className="flex gap-4">
            <button type="button" onClick={() => void addPartner()} disabled={pending} className={BUTTON}>
              {pending ? "Working…" : "Add partner"}
            </button>
            <button type="button" onClick={() => setAdding(false)} className={LINK_BUTTON}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {voided.length > 0 && (
        <div>
          <button type="button" onClick={() => setShowVoided((v) => !v)} className={LINK_BUTTON}>
            {showVoided ? "Hide" : "Show"} Voided ({voided.length})
          </button>
          {showVoided && (
            <ul className="mt-3 space-y-3">
              {voided.map((d) => (
                <DocumentRowView key={d.id} doc={d} signUrl={`${signBaseUrl}/sign/${d.id}`} canAct={false} onNotice={setNotice} />
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
