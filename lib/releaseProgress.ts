// Where a booking's signing stands across every signer (the person who
// booked plus any partners). A couples booking isn't complete until a partner
// copy exists and every unvoided copy is signed. Pure, for testing.
import type { DocumentAnswers, DocumentSchema } from "@/lib/documents/schema";

export type ProgressDoc = { signer_role: string | null; signed: boolean; voided_at: string | null };

export type ReleaseProgress = {
  /** Copies that must be signed (a missing partner on a couples booking counts). */
  required: number;
  signed: number;
  complete: boolean;
  /** Couples booking with no active partner copy yet. */
  missingPartner: boolean;
};

export function releaseProgress(docs: ProgressDoc[], opts: { couples: boolean }): ReleaseProgress {
  const live = docs.filter((d) => !d.voided_at);
  const primaries = live.filter((d) => (d.signer_role ?? "primary") !== "partner");
  const partners = live.filter((d) => d.signer_role === "partner");
  const primarySigned = primaries.some((d) => d.signed);
  const missingPartner = opts.couples && partners.length === 0;
  const required = 1 + partners.length + (missingPartner ? 1 : 0);
  const signed = (primarySigned ? 1 : 0) + partners.filter((d) => d.signed).length;
  return { required, signed, complete: primarySigned && !missingPartner && partners.every((d) => d.signed), missingPartner };
}

export function progressLabel(p: ReleaseProgress): string {
  if (p.complete) return p.required > 1 ? `All ${p.required} signed` : "Signed";
  if (p.missingPartner && p.signed === 0 && p.required === 2) return "0 of 2 signed · partner not added";
  return `${p.signed} of ${p.required} signed${p.missingPartner ? " · partner not added" : ""}`;
}

export type SignerAnswers = { name: string; answers: DocumentAnswers };

export type AgreementGroup = {
  groupLabel: string;
  kind: "multi" | "single";
  /** Options every signer chose. */
  agreed: string[];
  /** Options only some signers chose, with who chose them. */
  notAgreed: { label: string; chosenBy: string[] }[];
};

/** What every signer consented to, group by group. For a single-choice group
 *  (e.g. visibility) `agreed` is set only when everyone chose the same option;
 *  otherwise each person's choice is listed under notAgreed. */
export function agreedByAll(schema: DocumentSchema, signers: SignerAnswers[]): AgreementGroup[] {
  return schema.groups.map((g) => {
    const agreed: string[] = [];
    const notAgreed: { label: string; chosenBy: string[] }[] = [];
    for (const opt of g.options) {
      const chosenBy = signers.filter((s) => (s.answers[g.id] ?? []).includes(opt.id)).map((s) => s.name);
      if (chosenBy.length === 0) continue;
      if (chosenBy.length === signers.length) agreed.push(opt.label);
      else notAgreed.push({ label: opt.label, chosenBy });
    }
    return { groupLabel: g.label, kind: g.kind, agreed, notAgreed };
  });
}
