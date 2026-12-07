"use client";

import { useMemo, useState, type FormEvent } from "react";
import { splitTemplate, type DocumentSchema } from "@/lib/documents/schema";
import { OUTLINE_BUTTON } from "@/components/buttonStyles";
import SignaturePad from "./SignaturePad";
import SignedView from "./SignedView";

type Summary = { groupLabel: string; selected: string[] }[];
type SignedResult = { signerName: string; signedAt: string; summary: Summary };

const INPUT = "mt-2 w-full border-b border-border bg-transparent py-2 text-foreground outline-none focus:border-accent";
const LABEL = "block text-xs uppercase tracking-[0.15em] text-muted";

export default function DocumentForm({
  id,
  contractText,
  clientName,
  clientEmail,
  schema,
  today,
}: {
  id: string;
  contractText: string;
  clientName: string;
  clientEmail: string;
  schema: DocumentSchema;
  today: string;
}) {
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [signature, setSignature] = useState<string | null>(null);
  const [printedName, setPrintedName] = useState("");
  const [dob, setDob] = useState("");
  const [email, setEmail] = useState(clientEmail);
  const [consent, setConsent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [signed, setSigned] = useState<SignedResult | null>(null);

  const segments = useMemo(() => splitTemplate(contractText, schema), [contractText, schema]);

  function toggle(groupId: string, optionId: string, kind: "multi" | "single") {
    setError("");
    setAnswers((prev) => {
      const cur = prev[groupId] ?? [];
      if (kind === "single") return { ...prev, [groupId]: [optionId] };
      return { ...prev, [groupId]: cur.includes(optionId) ? cur.filter((x) => x !== optionId) : [...cur, optionId] };
    });
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/sign/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          answers,
          printedName,
          dob: schema.requireDob ? dob : undefined,
          email,
          signaturePng: signature,
          eConsent: consent,
        }),
      });
      const data: { error?: string; ok?: boolean; signedAt?: string; signerName?: string; summary?: Summary } =
        await response.json().catch(() => ({}));
      if (!response.ok || !data.ok || !data.signedAt || !data.signerName) {
        setError(data.error ?? "Something went wrong. Please try again.");
        setLoading(false);
        return;
      }
      setSigned({ signerName: data.signerName, signedAt: data.signedAt, summary: data.summary ?? [] });
    } catch {
      setError("Something went wrong. Please try again.");
      setLoading(false);
    }
  }

  if (signed) {
    return (
      <SignedView
        contractText={contractText}
        clientName={clientName}
        signerName={signed.signerName}
        signedAt={signed.signedAt}
        summary={signed.summary}

      />
    );
  }

  if (!Array.isArray(segments)) {
    return (
      <div className="mx-auto w-full max-w-3xl px-6 py-16 text-center sm:px-10">
        <p role="alert" className="text-sm text-red-700">
          This document can&rsquo;t be displayed right now. Please contact the studio.
        </p>
      </div>
    );
  }

  const canSubmit = !!signature && printedName.trim() && email.trim() && consent && (!schema.requireDob || dob) && !loading;

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-12 sm:px-10 sm:py-16">
      <div className="mb-8">
        <p className="text-xs uppercase tracking-[0.3em] text-muted">Please review and sign</p>
        <h1 className="mt-2 font-serif text-3xl italic text-foreground sm:text-4xl">{schema.title}</h1>
        <p className="mt-2 text-sm text-muted">Prepared for {clientName}</p>
      </div>

      <form onSubmit={handleSubmit} noValidate>
        <div className="border border-border p-5 text-sm leading-relaxed text-foreground sm:p-6">
          {segments.map((seg, i) => {
            if (seg.kind === "text") {
              return (
                <div key={i} className="whitespace-pre-wrap">
                  {seg.text}
                </div>
              );
            }
            const group = schema.groups.find((g) => g.id === seg.groupId)!;
            const picked = answers[group.id] ?? [];
            return (
              <fieldset key={i} className="my-5 border border-border p-4">
                <legend className="px-2 text-xs uppercase tracking-[0.15em] text-muted">{group.label}</legend>
                {group.hint && <p className="mb-2 text-xs text-muted">{group.hint}</p>}
                <div className="space-y-1">
                  {group.options.map((opt) => (
                    <label key={opt.id} className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
                      <input
                        type={group.kind === "multi" ? "checkbox" : "radio"}
                        name={group.id}
                        checked={picked.includes(opt.id)}
                        onChange={() => toggle(group.id, opt.id, group.kind)}
                        className="mt-0.5 h-5 w-5 shrink-0 accent-accent"
                      />
                      <span className="min-w-0 flex-1 break-words">{opt.label}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            );
          })}
        </div>

        <div className="mt-10 max-w-md space-y-6">
          <div>
            <p className={LABEL}>Sign here</p>
            <div className="mt-2">
              <SignaturePad
                onChange={(d) => {
                  setSignature(d);
                  setError("");
                }}
              />
            </div>
          </div>

          <div>
            <label htmlFor="printedName" className={LABEL}>
              Printed full legal name
            </label>
            <input
              id="printedName"
              autoComplete="name"
              value={printedName}
              onChange={(e) => {
                setPrintedName(e.target.value);
                setError("");
              }}
              className={INPUT}
            />
          </div>

          {schema.requireDob && (
            <div>
              <label htmlFor="dob" className={LABEL}>
                Date of birth
              </label>
              <input
                id="dob"
                type="date"
                autoComplete="bday"
                value={dob}
                max={today}
                onChange={(e) => {
                  setDob(e.target.value);
                  setError("");
                }}
                className={INPUT}
              />
              <p className="mt-1 text-xs text-muted">You must be at least {schema.minAge} to sign.</p>
            </div>
          )}

          <div>
            <label htmlFor="email" className={LABEL}>
              Email (your signed copy is sent here)
            </label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setError("");
              }}
              className={INPUT}
            />
          </div>

          <p className="text-sm text-foreground">
            Date:{" "}
            {new Date(`${today}T12:00:00Z`).toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" })}
          </p>

          <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm text-muted">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 accent-accent"
            />
            <span>
              I agree to sign this document electronically, and that my electronic signature is as binding as a
              handwritten one.
            </span>
          </label>

          <div role="alert" aria-live="assertive">
            {error && <p className="text-sm text-red-700">{error}</p>}
          </div>

          <button
            type="submit"
            disabled={!canSubmit}
            className={`w-full ${OUTLINE_BUTTON} disabled:cursor-not-allowed disabled:opacity-50`}
          >
            {loading ? "Signing…" : "Sign"}
          </button>
        </div>
      </form>
    </div>
  );
}
