# Model Release E-Sign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver a fillable, drawn-signature model release automatically for bookings whose appointment type requires it, with partner releases, signed PDFs emailed to both sides, and admin controls.

**Architecture:**
- A code registry of document schemas (`lib/documents/`) drives:
  - the signing page (field groups rendered inline at `{{field:<id>}}` markers in the template text);
  - server-side validation;
  - PDF rendering (`pdf-lib`).
- Contracts gain booking linkage, snapshot schema, answers, signature, a void state and a signer role.
- A delivery module creates and sends documents from every booking-confirmation path, and the admin UI exposes status and actions.

**Tech Stack:** Next.js 16 App Router (route `params` are Promises), Supabase (service-role `getSupabaseClient()`), Resend (`lib/email.ts` `sendClientEmail`), Vitest (`tests/*.test.ts`, `@/` alias), new dependency `pdf-lib`.

**Spec:** `docs/superpowers/specs/2026-12-07-model-release-esign-design.md` — read it first.

## Global Constraints

- **Read the Next docs first.** Before writing Next.js code, read the relevant guide in `node_modules/next/dist/docs/`. Do not add `middleware.ts`.
- **Branch and commits.** Work on branch `model-release-esign` in `~/Projects/portfolio-site`. Do not push. End every commit message with exactly `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Secrets and SQL.** Never edit or print `.env.local`. Never run SQL against any database; the owner runs `supabase/schema.sql` blocks.
- **Admin auth.**
  - Every admin page starts with `if (!(await requireAdmin())) return null;` before loading data; `tests/adminPageAuth.test.ts` enforces this.
  - Every `/api/admin/*` handler returns 401 unless `await requireAdmin()`.
- **Delivery is keyed only on `appointment_types.booking_document`.** Never infer it from a type name. A booking whose type has `booking_document` null must never create or send a document.
- **Client email may be null on admin bookings.** Then the document is created but not emailed. `sendClientEmail` already returns `{ ok: false, error: NO_EMAIL_ON_FILE }` for a null `to`.
- **Side effects never fail a booking.** Document creation and email failures after a booking is confirmed are logged (`console.error`), never thrown, and never change the booking response status.
- **Timezone.** Business-local dates use `lib/scheduling.ts` helpers (`utcIsoToBusinessDate`, `BUSINESS_TIME_ZONE`). Every `toLocale*` call passes `timeZone`.
- **The public signed view never shows the DOB or signature image.** `/sign/[id]` is a bearer-link page.
- **Verification.** Run `npm test`, `npx tsc --noEmit`, `npm run lint` and `npm run build` before each commit.

---

### Task 1: Schema SQL + document registry (pure logic)

**Files:**
- Modify: `supabase/schema.sql` (append)
- Create: `lib/documents/schema.ts`, `lib/documents/modelRelease.ts`
- Test: `tests/documents.test.ts`

**Interfaces — Produces:**
- `getDocumentSchema(type: string): DocumentSchema | null`
- `DOCUMENT_TYPE_OPTIONS: { type: string; label: string }[]`
- `splitTemplate(text, schema): Segment[] | { error: string }`
- `missingMarkers(text, schema): string[]`
- `validateSubmission(body: unknown, schema, today: string /*YYYY-MM-DD business date*/): { ok: true; value: SigningSubmission } | { ok: false; error: string }`
- `ageOn(dob: string, on: string): number`
- `summarizeAnswers(schema, answers): { groupLabel: string; selected: string[] }[]`
- `hasUnsignedDocument(rows: { signed: boolean; voided_at: string | null }[]): boolean`
- Types: `DocumentSchema`, `FieldGroup`, `DocumentAnswers`, `SigningSubmission`, `SignedFormData`, `Segment`

- [ ] **Step 1: Append the SQL.** Add this block to the end of `supabase/schema.sql`, verbatim:

```sql
-- ---------------------------------------------------------------------------
-- Model release e-sign / fillable documents (2026-12-07)
-- See docs/superpowers/specs/2026-12-07-model-release-esign-design.md.
-- Re-runnable.
-- ---------------------------------------------------------------------------
alter table appointment_types add column if not exists booking_document text;

alter table contracts alter column client_email drop not null;
alter table contracts add column if not exists booking_id uuid references bookings(id) on delete set null;
alter table contracts add column if not exists series_id uuid;
alter table contracts add column if not exists form_schema jsonb;
alter table contracts add column if not exists form_data jsonb;
alter table contracts add column if not exists signature_png text;
alter table contracts add column if not exists signer_user_agent text;
alter table contracts add column if not exists voided_at timestamptz;
alter table contracts add column if not exists signer_role text not null default 'primary';
alter table contracts drop constraint if exists contracts_signer_role_check;
alter table contracts add constraint contracts_signer_role_check
  check (signer_role in ('primary', 'partner'));
create index if not exists contracts_booking_id_idx on contracts (booking_id);
create unique index if not exists contracts_one_active_per_booking
  on contracts (booking_id, template_type)
  where booking_id is not null and voided_at is null and signer_role = 'primary';

-- reschedule_booking v4: v3 + documents follow the booking to its new row.
create or replace function reschedule_booking(
  p_booking_token uuid,
  p_new_start timestamptz,
  p_new_end timestamptz
) returns bookings
language plpgsql
as $$
declare
  v_old bookings;
  v_new bookings;
begin
  select * into v_old from bookings
    where booking_token = p_booking_token and status = 'confirmed'
    for update;

  if not found then
    raise exception 'booking_not_found_or_not_confirmed';
  end if;

  update bookings set status = 'canceled', canceled_at = now(), invoice_id = null
    where id = v_old.id;

  insert into bookings (
    appointment_type_id, client_name, client_email, client_phone,
    start_time, end_time, status, notes, booking_token,
    payment_intent_id, amount_paid_cents, discount_code, discount_cents,
    source, payment_method, internal_notes, series_id, invoice_id
  ) values (
    v_old.appointment_type_id, v_old.client_name, v_old.client_email, v_old.client_phone,
    p_new_start, p_new_end, 'confirmed', v_old.notes, v_old.booking_token,
    v_old.payment_intent_id, v_old.amount_paid_cents, v_old.discount_code, v_old.discount_cents,
    v_old.source, v_old.payment_method, v_old.internal_notes, v_old.series_id, v_old.invoice_id
  ) returning * into v_new;

  update invoices set booking_id = v_new.id where booking_id = v_old.id;
  update contracts set booking_id = v_new.id where booking_id = v_old.id;

  return v_new;
end;
$$;

revoke execute on function reschedule_booking(uuid, timestamptz, timestamptz)
  from public, anon, authenticated;

-- Keep whatever model_release text existed, then install the rewritten,
-- fillable release (owner-approved copy, 2026-12-07). Only replaces text
-- that can't drive the form (no field markers).
insert into templates (template_type, content)
  select 'model_release_previous', content from templates
  where template_type = 'model_release' and content not like '%{{field:medium}}%'
on conflict (template_type) do update set content = excluded.content, updated_at = now();

update templates set updated_at = now(), content = $release$MODEL RELEASE & STUDIO CONDUCT AGREEMENT
Last updated: December 2026

This agreement is between {{client_name}} ("Model") and Zach K. Johnson ("Photographer") of ZK Imagery, LLC, 2101 W Broadway, Columbia, MO 65203 ("the Business").

1. MEDIA PERMISSIONS
Subject to the Model's choices in Section 3, which control over anything else in this agreement, the Model grants Photographer and the Business the perpetual right to take, use, publish and republish photographs, video and other visual media of the Model from this session — in whole or in part, edited or composited, under the Model's own name or a fictitious name (unless Anonymous or Private is chosen) — in any medium now known or later developed, including print and online, for art, editorial, portfolio, promotion, advertising or trade.

No image or video will be published or shared until the Model has reviewed and approved it.

The Model consents to editing, retouching and compositing, including changes to color, size, shape, perspective, context and background. The Model releases Photographer, the Business and anyone acting with their permission from any claim arising from such changes, or from use consistent with this agreement, including claims of libel or violation of the right of publicity or privacy.

The Model may receive and keep all completed photographs and use them for any purpose consistent with the visibility chosen in Section 3.

2. STUDIO CONDUCT
Before the session, the Model will tell Photographer about any needs, accommodations, medical issues (such as allergies to materials, fabrics or food) or limits that could affect the shoot.

Photographer will never approach or touch the Model without asking first and receiving explicit consent. Any touch is limited to directing a pose, adjusting hair or hand placement, placing a costume or lingerie piece, or helping when the Model asks.

Both parties will act professionally during the session and in any later communication about it. Crude comments, suggestions, or physical or sexual contact not agreed to before the shoot will not be tolerated from either party. If the Model behaves this way, the session ends and the Model will be asked to leave the studio. If Photographer does, the Model may end the session immediately.

The Model may pause or end the session, or withdraw consent to any content, at any time and for any reason.

Photographer may stop a session at any time if this agreement is violated, or at his discretion. Photographer will not shoot anything racist, sexist, violent, degrading, overtly political or non-consensual (including consensual non-consensual), or otherwise in poor taste. If the Model asks for such content, or keeps asking after being told no, the session ends and the Model will be asked to leave.

3. CONSENT TO CONTENT
This session has been advertised, discussed and understood to be erotic, sensual and/or sexually explicit. Check each option you consent to and leave unchecked anything you don't. Nothing will be asked for or shot that isn't checked here.

{{field:medium}}

{{field:visibility}}

{{field:style}}

Depending on the content chosen, Photographer may give explicit direction, limited to what is being shot. Photographer will have no sexual contact with the Model. Any partner who appears must be a consenting adult, must sign their own copy of this agreement and must show valid photo ID before shooting begins. If consent is withdrawn at any point, or anything not agreed to is suggested, the shoot stops immediately.

4. AGE AND IDENTIFICATION
The Model confirms they are at least 18 years old and able to sign contracts in their own name. The Model must show a valid government-issued photo ID (driver's license, state ID or passport) on the day of the shoot. Photographer will check it visually and will not keep a copy. Without valid ID, the shoot will not happen.

5. RELEASE OF LIABILITY
To the fullest extent permitted by law, the Model releases and holds harmless Photographer, the Business and their employees, contractors, agents, representatives, heirs and assigns from any claim, demand or cause of action arising from the Model's participation in the session, including injury, loss or damage. The Model understands the risks involved and accepts responsibility for them. This release does not cover gross negligence or intentional misconduct.

6. GENERAL
This agreement is governed by the laws of Missouri. If any part is found unenforceable, the rest remains in effect. It binds the Model and the Model's heirs, legal representatives and assigns. The Model has read this agreement in full before signing and understands it.$release$
where template_type = 'model_release' and content not like '%{{field:medium}}%';

notify pgrst, 'reload schema';
```

- [ ] **Step 2: Write the failing tests** in `tests/documents.test.ts`. Cover:
  - **`getDocumentSchema`:** returns the model release; `null` for an unknown type and for `"booking_agreement"`.
  - **`splitTemplate`:**
    - text/field/text segments come back in order;
    - an unknown `{{field:x}}` returns `{ error }`;
    - text with no markers returns one text segment.
  - **`missingMarkers`:** lists exactly the missing group ids; empty when all three are present.
  - **`ageOn`:**
    - `ageOn("2008-12-07","2026-12-07") === 18`;
    - `ageOn("2008-12-08","2026-12-07") === 17`;
    - a Feb-29 birthday on a non-leap year counts the birthday as Mar 1: `ageOn("2008-02-29","2026-02-28") === 17`, and `ageOn("2008-02-29","2026-03-01") === 18`.
  - **`validateSubmission`**, using a valid base body:
    - `answers: {medium:["photo"],visibility:["anonymous"],style:["lingerie","topless"]}`
    - `printedName: " Jane Doe "`
    - `dob: "1990-05-01"`
    - `email: " jane@example.com "`
    - `signaturePng: "data:image/png;base64,iVBORw0KGgo="`
    - `eConsent: true`
    - `today: "2026-12-07"`

    It should accept the base body and trim the name and email. It should reject:
    - `medium: []`;
    - `visibility` with 0 or 2 ids;
    - an unknown option id;
    - an unknown group key;
    - an empty printed name;
    - a bad email;
    - a missing DOB;
    - a DOB making them 17;
    - a malformed DOB `"1990-13-01"`;
    - a future DOB;
    - a signature that isn't a png data URL;
    - a signature string longer than 280_000 chars;
    - `eConsent: false`;
    - a non-object body.

    `style: []` and a missing `style` key are both accepted, normalized to `[]`.
  - **`summarizeAnswers`:** returns groups in schema order with option labels in schema order; a group with nothing selected returns `selected: []`.
  - **`hasUnsignedDocument`:**
    - `[]` → false;
    - `[{signed:true,voided_at:null}]` → false;
    - `[{signed:false,voided_at:"x"}]` → false;
    - `[{signed:true,voided_at:null},{signed:false,voided_at:null}]` → true.

- [ ] **Step 3: Run `npx vitest run tests/documents.test.ts`** and expect it to fail (modules missing).

- [ ] **Step 4: Implement `lib/documents/schema.ts`.**

```ts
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
  const email = typeof b.email === "string" ? b.email.trim() : "";
  if (!EMAIL_REGEX.test(email)) return { ok: false, error: "Enter a valid email address." };
  let dob: string | null = null;
  if (schema.requireDob) {
    dob = typeof b.dob === "string" ? b.dob : "";
    if (!realDate(dob) || dob > today) return { ok: false, error: "Enter a valid date of birth." };
    if (ageOn(dob, today) < schema.minAge) return { ok: false, error: `You must be at least ${schema.minAge} to sign.` };
  }
  const sig = typeof b.signaturePng === "string" ? b.signaturePng : "";
  if (!SIGNATURE_RE.test(sig) || sig.length > MAX_SIGNATURE_CHARS) return { ok: false, error: "Please sign in the signature box." };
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
```

- [ ] **Step 5: Implement `lib/documents/modelRelease.ts`.** Use the labels exactly as written here:

```ts
import type { DocumentSchema } from "./schema";

// Field groups for templates.model_release ({{field:<id>}} markers).
// Labels are owner-approved copy (2026-12-07) — snapshotted into each
// contract's form_schema, so changing them never alters a sent document.
export const MODEL_RELEASE_SCHEMA: DocumentSchema = {
  type: "model_release",
  title: "Model Release & Studio Conduct Agreement",
  requireDob: true,
  minAge: 18,
  groups: [
    {
      id: "medium",
      kind: "multi",
      minSelected: 1,
      label: "Medium",
      options: [
        { id: "photo", label: "Photo" },
        { id: "video", label: "Video" },
      ],
    },
    {
      id: "visibility",
      kind: "single",
      label: "Visibility (choose one)",
      options: [
        { id: "public", label: "Public — face and distinguishing features may appear in final media" },
        { id: "anonymous", label: "Anonymous — face won't appear in final media (Photographer is not responsible for editing out tattoos, piercings or other body modifications)" },
        { id: "private", label: "Private — images may not be displayed publicly, including online, by Photographer or the Model" },
      ],
    },
    {
      id: "style",
      kind: "multi",
      minSelected: 0,
      label: "Content",
      options: [
        { id: "lingerie", label: "Lingerie and/or underwear" },
        { id: "topless", label: "Topless" },
        { id: "nude", label: "Fully nude (topless and bottomless)" },
        { id: "kink_gear", label: "Kink-related gear (the studio has some; bring any personal gear you'd like to use)" },
        { id: "impact", label: "Impact / spanking (solo or with a consenting partner)" },
        { id: "rope", label: "Shibari, rope or restraint bondage (self-tie or with a consenting partner)" },
        { id: "simulated_solo", label: "Simulated solo sexual activity (talk with Photographer beforehand about what you're comfortable with)" },
        { id: "unsimulated_solo", label: "Unsimulated solo sexual activity (bring any personal toys or devices; the studio doesn't provide them)" },
        { id: "unsimulated_partner", label: "Unsimulated sexual activity with a consenting partner (consent must be confirmed before shooting; the shoot stops immediately if it's withdrawn)" },
      ],
    },
  ],
};
```

- [ ] **Step 6: Run the tests** and expect PASS. Then run the full verification set and commit with the message `Documents: schema registry, model release fields, SQL (columns, reschedule v4, release copy)`.

---

### Task 2: Signed PDF rendering

**Files:**
- Modify: `package.json` (`npm install pdf-lib`)
- Create: `lib/documents/pdf.ts`
- Test: `tests/documentPdf.test.ts`

**Interfaces:**
- **Consumes:** `DocumentSchema`, `DocumentAnswers`, `splitTemplate`, `summarizeAnswers` from Task 1.
- **Produces:**

```ts
export async function renderSignedDocumentPdf(input: {
  schema: DocumentSchema;
  contractText: string; // filled template text with {{field:..}} markers
  signerRole: "primary" | "partner";
  form: SignedFormData;
  signaturePng: string | null; // data URL
  signedAt: string; // ISO
  signerIp: string | null;
  contractId: string;
}): Promise<Uint8Array>
```

**Requirements:**
- Letter size with 54pt margins, using StandardFonts Helvetica and Helvetica-Bold.
- Wrap text to width yourself: split on spaces and measure with `font.widthOfTextAtSize`. Paragraphs come from blank lines. Add a new page when the cursor passes the bottom margin.
- Title first: `schema.title`, plus "(Partner copy)" when `signerRole` is partner.
- Then the document text segments in order. A field segment renders its group label in bold, then one line per option as `[X] label` or `[ ] label`, wrapped with a hanging indent.
- Use plain ASCII `[X]`/`[ ]`. WinAnsi fonts can't encode ☒. Before drawing any text, replace characters WinAnsi can't encode (curly quotes become straight quotes, the em dash becomes `--`, anything else non-encodable becomes `?`). Write a small `toWinAnsi(s)` helper and use it for every `drawText`.
- Then a "Signed" block:
  - the signature image, embedded with `embedPng` from the base64 part and scaled to at most 220×80;
  - Printed name, Date of birth (when present), Email, Signed (`signedAt` formatted in `BUSINESS_TIME_ZONE` with the zone name);
  - a small grey audit line: `Contract <id> · IP <ip or "unknown">`.
- If `signaturePng` fails to embed, render "(signature on file)" and don't throw.

**Tests** (in `tests/documentPdf.test.ts`):
- Render using `MODEL_RELEASE_SCHEMA` and a 3-paragraph text with all three markers. The bytes should start with `%PDF`. `PDFDocument.load(bytes).getPageCount() >= 1`.
- The same render with `signaturePng: null` still produces a PDF.
- A long text (200 repeated paragraphs) produces more than 1 page.
- Use this 1×1 PNG data URL:
  `data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==`

Commit message: `Documents: signed PDF rendering (pdf-lib)`.

---

### Task 3: Delivery — create, send, sign-complete emails; hook into booking flows

**Files:**
- Create: `lib/documents/delivery.ts`
- Modify:
  - `lib/email.ts`
  - `app/api/bookings/route.ts` (free/discount confirm path)
  - `lib/bookingsWebhook.ts`
  - `app/api/admin/bookings/route.ts` and `lib/adminBooking.ts` (`sendDocument` payload flag)
  - `app/api/admin/bookings/[id]/cancel/route.ts`
  - `app/api/manage/[token]/cancel/route.ts`
  - `lib/sessionReminders.ts` and the reminder email function in `lib/email.ts`
- Test: `tests/adminBooking.test.ts` (extend)

**Interfaces — Produces (`lib/documents/delivery.ts`):**

```ts
export type DocumentRow = { id: string; template_type: string; client_name: string; client_email: string | null; signed: boolean; signed_at: string | null; voided_at: string | null; signer_role: "primary" | "partner"; email_sent_at: string | null; created_at: string; booking_id: string | null; series_id: string | null };
// Creates the primary document for a booking if its type has booking_document and no active primary exists for the booking (or its series). Idempotent. Returns the row (existing or new) or null when the type has no document.
export async function ensureBookingDocument(bookingId: string): Promise<DocumentRow | null>;
// Creates a document for an arbitrary signer on a booking (partner, or a fresh primary after void).
export async function createDocumentForBooking(params: { bookingId: string; role: "primary" | "partner"; signerName: string; signerEmail: string | null }): Promise<{ ok: true; row: DocumentRow } | { ok: false; error: string }>;
// Emails the signing link; sets email_sent/email_sent_at on success. No-op error when no email.
export async function sendDocumentEmail(contractId: string): Promise<{ ok: true } | { ok: false; error: string }>;
// Convenience for confirmation paths: ensure + send (when the row is new or never emailed). Never throws.
export async function deliverBookingDocument(bookingId: string, opts: { send: boolean }): Promise<void>;
// Voids every unsigned, unvoided document on a booking (cancellation). Never throws.
export async function voidUnsignedDocuments(bookingId: string): Promise<void>;
// After a successful signature: render the PDF, email the client and the owner. Never throws.
export async function notifyDocumentSigned(contractId: string): Promise<void>;
```

**Requirements:**
- **Creating a document.**
  - Load the template (`templates.content` where `template_type = booking_document`).
  - Refuse when the content contains `PLACEHOLDER TEXT` or `missingMarkers(...)` is non-empty. Log it and return null / an error saying the template needs editing.
  - Fill it with `fillTemplate` from `lib/contracts.ts`:
    - `clientName` = signer name;
    - `clientEmail` = email or `""`;
    - `sessionType` = type name;
    - `sessionDate` = `formatTimeRange(start,end)`.
  - Insert `template_type`, `client_name`, `client_email`, `contract_text`, `form_schema` (the schema object), `booking_id`, `series_id` (the booking's), `signer_role` and `appointment_date` (the booking's `start_time`).
- **Series.** `ensureBookingDocument` first looks for an active primary row with `booking_id = id` **or** (when the booking has `series_id`) `series_id = series_id`, and returns it if found. A unique violation (`23505`) on insert means one was just created: re-select it and return it.
- **Emails, added to `lib/email.ts`:**
  - `sendDocumentSigningEmail({ to, signerName, title, url, sessionWhen, role })`. Subject: "Please sign your model release before your session". Partner subject: "Please sign your model release for <client>'s session". Use the button "Review & sign", linking to `${SITE_URL}/sign/<id>`.
  - `sendDocumentSignedEmails({...})`. Sends two emails, each with the PDF attachment (filename `model-release-<slug-name>-<YYYY-MM-DD>.pdf`):
    - to the client (`client_email` from `form_data.email`): "Your signed model release";
    - to the owner (`BUSINESS.email`): subject "Model release signed — <name>, <session date>", or "Partner release signed — <partner> (for <client>'s session)". The intro lists `summarizeAnswers` as "<group>: <labels joined by ', '>" with "none" when empty.
  - Extend the `Attachment` type and the Resend call so attachments can be binary: accept `content: string | Uint8Array` and use `Buffer.from(...)` either way.
- **Hooks.** Each call is wrapped so failures are logged only:
  - **Public free/discount confirm:** call `deliverBookingDocument(booking.id, { send: true })` after the confirmation email.
  - **Stripe webhook confirm:** the same.
  - **Admin create:**
    - Add `sendDocument: boolean` to `AdminBookingPayload`. Parse it as `body.sendDocument !== false` (default true) AND `clientEmail !== null`.
    - After insert, call `deliverBookingDocument(created[0].id, { send: payload.sendDocument })` once. The series is covered by the first booking.
    - The response adds `document: { created: boolean; emailed: boolean }`.
    - Add tests in `tests/adminBooking.test.ts`: the default is true; `false` is respected; a null email forces false.
  - **Admin cancel and client manage cancel:** call `voidUnsignedDocuments(bookingId)` for each canceled booking. For a series document, only void it when no other confirmed booking remains in the series.
- **Reminders.**
  - `sendDueSessionReminders` also selects the booking's active, unsigned documents: one query for the due booking ids, matching `booking_id in (...)` or the booking's `series_id`.
  - When any exist and the client has an email, pass `documentUrl` (the primary's `/sign/<id>`, or the first unsigned one) to `sendSessionReminderEmail`. That function appends a paragraph and a button: "Your model release isn't signed yet — please sign it before your session."

Commit message: `Documents: delivery on booking confirm, signing/signed emails, cancel voids, reminder link`.

---

### Task 4: Admin document APIs + template guard + manual contracts

**Files:**
- Create:
  - `app/api/admin/bookings/[id]/documents/route.ts`
  - `app/api/admin/contracts/[id]/void/route.ts`
  - `app/api/admin/contracts/[id]/pdf/route.ts`
- Modify:
  - `app/api/admin/contracts/route.ts`
  - `app/api/admin/contracts/[id]/send-email/route.ts`
  - `app/api/admin/templates/[type]/route.ts`

**Requirements** (every handler `requireAdmin`):
- **`POST /api/admin/bookings/[id]/documents`** with body `{ action: "send" | "partner", name?, email? }`:
  - `send`: `ensureBookingDocument`, then `sendDocumentEmail` on the primary. Returns 409 "This booking's type doesn't use a document" when `ensureBookingDocument` returns null.
  - `partner`: requires `name`; `email` is optional and validated with `EMAIL_REGEX` when present. Calls `createDocumentForBooking({ role: "partner" })`, then sends when there's an email.
  - Returns `{ ok, documentId, emailed }`.
- **`POST /api/admin/contracts/[id]/void`** with body `{ resend: boolean }`:
  - Sets `voided_at` (409 when already voided).
  - When `resend` is true and the row has a `booking_id`, creates a fresh copy with the same role and signer (`createDocumentForBooking`) and emails it when there's an email.
  - Returns `{ ok, newDocumentId? , emailed }`.
- **`GET /api/admin/contracts/[id]/pdf`:**
  - 404 unless the row is signed.
  - Renders with `renderSignedDocumentPdf`, using the row's `form_schema`, falling back to `getDocumentSchema(template_type)`.
  - Returns `application/pdf` with `Content-Disposition: attachment; filename="..."` and `Cache-Control: no-store`.
- **Send email route** (`send-email`): refuse voided contracts (409) and null emails (409).
- **Manual contracts** (`app/api/admin/contracts/route.ts`): when `getDocumentSchema(templateType)` exists, reject templates missing markers, and set `form_schema` on insert.
- **Template save** (`templates/[type]`): when the type has a schema and `missingMarkers(content)` is non-empty, return 400 with "Keep these fields in the text: {{field:medium}}, ..." for the missing ones.
- **`/admin/templates` UI:** for schema types, show a one-line hint listing the required `{{field:...}}` markers.

Commit message: `Documents: admin send/partner/void/pdf APIs, template marker guard`.

---

### Task 5: Signing page and sign API

**Files:**
- Modify: `app/sign/[id]/page.tsx`, `app/sign/[id]/SignedView.tsx`, `app/api/sign/[id]/route.ts`
- Create: `app/sign/[id]/DocumentForm.tsx`, `app/sign/[id]/SignaturePad.tsx`

**Requirements:**
- **Page.**
  - Select also `form_schema`, `form_data`, `voided_at`, `signer_role`, `client_email`, `template_type`.
  - Voided: render a "This document was replaced" notice, with no form.
  - No `form_schema`: keep today's `SignatureForm` exactly.
  - Schema document unsigned: render `DocumentForm`.
  - Schema document signed: render `SignedView`, passing the summary (`summarizeAnswers`) and NOT the DOB or signature.
- **`DocumentForm`** (client component):
  - Splits `contract_text` with `splitTemplate`. A malformed template shows an error message rather than crashing.
  - Text segments render with `whitespace-pre-wrap`.
  - Field segments render a fieldset with legend = group label: checkboxes for `multi`, radios for `single`. The option label text wraps, with large tap targets.
  - Signing block:
    - `SignaturePad`;
    - printed legal name;
    - date of birth (`<input type="date">` when `requireDob`);
    - email, prefilled from `client_email`;
    - an auto "Date: <today in business tz>" line;
    - the checkbox "I agree to sign this document electronically, and that my electronic signature is as binding as a handwritten one."
  - Submits JSON matching `validateSubmission`. Shows the server error inline, keeping the inputs. On success, swaps to `SignedView`.
- **`SignaturePad`:**
  - A canvas using pointer events (mouse, touch, pen), with `touch-action: none` and a devicePixelRatio-scaled backing store.
  - A Clear button.
  - Calls `onChange(dataUrl | null)` on stroke end, exporting with `canvas.toDataURL("image/png")`.
  - Before exporting, draw onto an offscreen canvas no larger than 600×200 CSS px. This keeps the data URL well under `MAX_SIGNATURE_CHARS`.
  - Accessible label "Draw your signature".
- **API** (`POST /api/sign/[id]`):
  - Keep the legacy body path for contracts without `form_schema`.
  - For schema contracts:
    - `checkRateLimit` by IP (endpoint `"sign"`; follow the existing usage in `app/api/bookings/route.ts`) → 429.
    - Load the row: 404 when missing, 409 when voided or signed.
    - `validateSubmission(body, row.form_schema, today)`, where `today = utcIsoToBusinessDate(new Date().toISOString())`.
    - Update with the `.eq("signed", false).is("voided_at", null)` guard, setting `signed`, `signed_at`, `signer_name = printedName`, `signer_ip`, `signer_user_agent` (`request.headers.get("user-agent")`, sliced to 400), `form_data = { answers, printedName, dob, email }` and `signature_png`.
    - Then `await notifyDocumentSigned(id)` (it never throws).
    - Respond `{ ok: true, signedAt, signerName, summary }`. Never echo the DOB or the signature.
- **`SignedView`:**
  - Accepts an optional `summary`, rendered as a "Your choices" list above the text. Replace the field markers in the text display with nothing (strip `{{field:...}}`).
  - Fix its `toLocaleString` to pass `timeZone: BUSINESS_TIME_ZONE` and `timeZoneName: "short"`.
  - Line: "A signed copy has been emailed to you."

Commit message: `Documents: fillable signing page with drawn signature, sign API, signed view`.

---

### Task 6: Admin UI

**Files:**
- Modify:
  - appointment types: `app/admin/appointment-types/AppointmentTypeForm.tsx`, `AppointmentTypeList.tsx`, `app/api/admin/appointment-types/route.ts`, `[id]/route.ts`
  - `app/admin/bookings/new/AdminBookingForm.tsx` and `new/page.tsx` (types carry `booking_document`)
  - `app/admin/bookings/[id]/page.tsx`, `BookingDetail.tsx`, `shared.ts`
  - `app/admin/clients/page.tsx`, `lib/clientRollup.ts` (+ test), `app/admin/clients/UpcomingSessions.tsx`
  - `app/admin/dashboard/page.tsx`
- Create: `app/admin/bookings/[id]/DocumentPanel.tsx`

**Requirements:**
- **Appointment types:**
  - A "Document to send when booked" select: None + `DOCUMENT_TYPE_OPTIONS`. Saved as `bookingDocument` → `booking_document`.
  - The API validates it as null or a key with `getDocumentSchema`.
  - The list shows a small "Model release" tag on types that have it.
- **Book client:**
  - When the selected type has `booking_document`, show the checkbox "Send model release" (checked).
  - It's disabled with the note "No email — copy the signing link from the booking page" when the email is blank.
  - It's sent as `sendDocument`. Hidden entirely for types without a document.
  - The result panel adds "Model release sent", or "created (not emailed)" from `document`.
- **Booking detail → `DocumentPanel`:**
  - The server page loads this booking's documents: `booking_id = id`, or `series_id = booking.series_id` when set. Order by `created_at`, including voided ones.
  - It also loads the type's `booking_document`.
  - The panel renders when the type has a document or any rows exist. Primary first, then partners, then a collapsed "Voided (n)" list.
  - Per active row:
    - status: Not sent / Sent <date> / Signed <date>;
    - when signed, the consent summary (`summarizeAnswers` with the row's `form_schema`) and a Download PDF link (`/api/admin/contracts/<id>/pdf`);
    - Copy signing link;
    - Send/Resend (hidden when there's no email);
    - Void & resend, behind a confirm step: "Void this copy and send a new one?";
    - Void only (for partners).
  - Actions:
    - **Send model release:** shown when the type has a document and no active primary exists, or always as resend.
    - **Add partner:** an inline form with name and email (optional).
  - Uses `router.refresh()` after actions. All copy is plain-language.
- **Upcoming sessions:**
  - Extend `RollupBookingRow` and `UpcomingSession` with `needsDocument: boolean` and `documentUnsigned: boolean`.
  - The clients page selects `appointment_types(name, booking_document)`. It loads active documents for those booking ids and series ids in one query, then computes `documentUnsigned = needsDocument && (no active primary || hasUnsignedDocument(active rows))`.
  - Show a small "Release unsigned" tag on the row. Add tests to `tests/clientRollup.test.ts` for the passthrough.
- **Contracts dashboard:**
  - Select `booking_id`, `voided_at` and `signer_role`.
  - Show a "Partner" tag, link "Booking" to `/admin/bookings/<booking_id>`, and hide voided rows unless `?voided=1`, with a "Show voided" link toggling it.

Commit message: `Documents: admin UI — type setting, book-client checkbox, booking panel, unsigned tags, dashboard`.

---

## Deploy (controller, after the final review)

1. Extract the Task 1 SQL block to the scratchpad for the owner.
2. The owner runs it in the Supabase SQL editor.
3. Push `main` (with the owner's approval).
4. Live check, per the spec's Testing section.
