import { EMAIL_REGEX } from "../scheduling";
import { MODEL_RELEASE_SCHEMA } from "./modelRelease";

export type FieldOption = { id: string; label: string };
export type FieldGroup = {
  id: string;
  kind: "multi" | "single";
  label: string;
  hint?: string;
  options: FieldOption[];
  minSelected?: number; // multi only; default 0
};
export type DocumentSchema = {
  type: string;
  title: string;
  groups: FieldGroup[];
  requireDob: boolean;
  minAge: number;
};
export type DocumentAnswers = Record<string, string[]>;
export type SignedFormData = { answers: DocumentAnswers; printedName: string; dob: string | null; email: string };
export type SigningSubmission = SignedFormData & { signaturePng: string; eConsent: true };
export type Segment = { kind: "text"; text: string } | { kind: "field"; groupId: string };

const SCHEMAS: Record<string, DocumentSchema> = { model_release: MODEL_RELEASE_SCHEMA };

// Shown in the appointment-type "Document to send when booked" select.
export const DOCUMENT_TYPE_OPTIONS = [{ type: "model_release", label: "Model release" }];

export function getDocumentSchema(type: string): DocumentSchema | null {
  return Object.prototype.hasOwnProperty.call(SCHEMAS, type) ? SCHEMAS[type] : null;
}

const MARKER = /\{\{field:([a-z0-9_]+)\}\}/g;

export function splitTemplate(text: string, schema: DocumentSchema): Segment[] | { error: string } {
  const ids = new Set(schema.groups.map((g) => g.id));
  const out: Segment[] = [];
  let last = 0;
  for (const m of text.matchAll(MARKER)) {
    if (!ids.has(m[1])) return { error: `Unknown field "${m[1]}".` };
    if (m.index! > last) out.push({ kind: "text", text: text.slice(last, m.index) });
    out.push({ kind: "field", groupId: m[1] });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ kind: "text", text: text.slice(last) });
  return out;
}

export function missingMarkers(text: string, schema: DocumentSchema): string[] {
  return schema.groups.map((g) => g.id).filter((id) => !text.includes(`{{field:${id}}}`));
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function realDate(s: string): boolean {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

// Whole years from dob to `on` (both YYYY-MM-DD). A Feb 29 birthday
// turns over on Mar 1 in non-leap years.
export function ageOn(dob: string, on: string): number {
  const [by, bm, bd] = dob.split("-").map(Number);
  const [oy, om, od] = on.split("-").map(Number);
  let age = oy - by;
  if (om < bm || (om === bm && od < bd)) age -= 1;
  return age;
}

const SIGNATURE_RE = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;
export const MAX_SIGNATURE_CHARS = 280_000;

export function validateSubmission(
  body: unknown,
  schema: DocumentSchema,
  today: string,
): { ok: true; value: SigningSubmission } | { ok: false; error: string } {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return { ok: false, error: "Invalid request." };
  const b = body as Record<string, unknown>;
  const raw = (typeof b.answers === "object" && b.answers !== null && !Array.isArray(b.answers) ? b.answers : {}) as Record<string, unknown>;
  const groupIds = new Set(schema.groups.map((g) => g.id));
  for (const k of Object.keys(raw)) if (!groupIds.has(k)) return { ok: false, error: "Invalid answers." };
  const answers: DocumentAnswers = {};
  for (const g of schema.groups) {
    const v = raw[g.id] ?? [];
    if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) return { ok: false, error: "Invalid answers." };
    const ids = new Set(g.options.map((o) => o.id));
    const picked = g.options.map((o) => o.id).filter((id) => (v as string[]).includes(id));
    if ((v as string[]).some((x) => !ids.has(x))) return { ok: false, error: "Invalid answers." };
    if (g.kind === "single" && picked.length !== 1) return { ok: false, error: `Choose one option for ${g.label}.` };
    if (g.kind === "multi" && picked.length < (g.minSelected ?? 0)) return { ok: false, error: `Choose at least one option for ${g.label}.` };
    answers[g.id] = picked;
  }
  const printedName = typeof b.printedName === "string" ? b.printedName.trim() : "";
  if (!printedName) return { ok: false, error: "Type your full legal name." };
  if (printedName.length > 200) return { ok: false, error: "Name is too long (200 characters max)." };
  const email = typeof b.email === "string" ? b.email.trim() : "";
  if (email.length > 254) return { ok: false, error: "Email address is too long (254 characters max)." };
  if (!EMAIL_REGEX.test(email)) return { ok: false, error: "Enter a valid email address." };
  let dob: string | null = null;
  if (schema.requireDob) {
    dob = typeof b.dob === "string" ? b.dob : "";
    if (!realDate(dob) || dob > today) return { ok: false, error: "Enter a valid date of birth." };
    if (ageOn(dob, today) < schema.minAge) return { ok: false, error: `You must be at least ${schema.minAge} to sign.` };
  }
  const sig = typeof b.signaturePng === "string" ? b.signaturePng : "";
  if (!SIGNATURE_RE.test(sig) || sig.length > MAX_SIGNATURE_CHARS || !sig.slice(sig.indexOf(",") + 1).startsWith("iVBORw0KGgo"))
    return { ok: false, error: "Please sign in the signature box." };
  if (b.eConsent !== true) return { ok: false, error: "Please agree to sign electronically." };
  return { ok: true, value: { answers, printedName, dob, email, signaturePng: sig, eConsent: true } };
}

export function summarizeAnswers(schema: DocumentSchema, answers: DocumentAnswers): { groupLabel: string; selected: string[] }[] {
  return schema.groups.map((g) => ({
    groupLabel: g.label,
    selected: g.options.filter((o) => (answers[g.id] ?? []).includes(o.id)).map((o) => o.label),
  }));
}

export function hasUnsignedDocument(rows: { signed: boolean; voided_at: string | null }[]): boolean {
  return rows.some((r) => !r.voided_at && !r.signed);
}

// A contract is a "schema document" iff it carries a snapshotted form_schema.
// Rows with a null snapshot (e.g. pre-existing model_release contracts with
// plain text and no field markers) stay on the legacy typed-name flow, so
// signing never falls back to the registry.
export function snapshotSchema(row: { form_schema: unknown }): DocumentSchema | null {
  const s = row.form_schema as Partial<DocumentSchema> | null;
  return s && typeof s === "object" && Array.isArray(s.groups) ? (s as DocumentSchema) : null;
}
