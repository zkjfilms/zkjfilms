# Model release e-sign — design

**Date:** 2026-12-07 · **Status:** owner approved ("This is all great", 2026-12-07)

## Context

The owner's model release is a 4-page PDF (`~/Downloads/ModelRelease2026.pdf`, "Model Release & Studio Conduct Contract") with no fillable fields. Clients currently get it outside the site.

The site already has a contracts system:
- `templates` rows (edited in `/admin/templates`, `{{token}}` placeholders, seeded `model_release` placeholder).
- `contracts` rows snapshotting filled text (`contract_text`).
- A public typed-name signing page `/sign/[id]` (`app/sign/[id]`, `app/api/sign/[id]`).
- The Contracts dashboard (`/admin/dashboard`) and manual creation (`/admin/contracts/new`).

It has no fillable fields, no drawn signature, no link to bookings, no automatic delivery, no owner notification and no signed copy.

The owner wants the release delivered automatically for fine art / nude boudoir bookings — **never** for other types ("I don't want my nude release sent to a client looking for headshots or wedding photos") — filled out and signed online, and routed back. Later the same system should carry wedding and event contracts, so it is built as a generic *fillable document* system, with the model release as its first document.

## Decisions

**Delivery is keyed on appointment type.**
- New `appointment_types.booking_document` (text, null = none): the `template_type` of the document sent when that type is booked. Admin UI: "Document to send when booked" → None / Model release.
- The UI lists only templates that have a field schema in code, so typos can't happen.
- Only bookings whose type has it set ever create or send one.

**When the document goes out:**
- Public bookings: on confirmation — the free / 100%-discount path in `app/api/bookings/route.ts`, and the Stripe webhook `lib/bookingsWebhook.ts`.
- Admin bookings: a "Send model release" checkbox (checked) on Book client, shown only when the chosen type has a document. Unchecked still *creates* the document, so the panel and its link exist, but doesn't email it.
- A repeating series creates **one** document (linked to the first booking, `series_id` set) covering the series.
- No client email → created but not sent; the owner copies the link.

**Fillable documents (code registry, `lib/documents/`).**
- Each document type has a `DocumentSchema`: title, field groups and signing-block requirements. `model_release` is the only one for now.
- The template text holds group markers `{{field:<groupId>}}` where the PDF had blanks.
- Group kinds:
  - `multi` — checkboxes, with an optional `minSelected`;
  - `single` — radio group, exactly one required.
- `model_release` groups, with labels verbatim from the PDF:
  - `medium` (multi, minSelected 1): Photo, Video.
  - `visibility` (single):
    - Public (Face & Distinguishing Features included in final media)
    - Anonymous (Face not included…)
    - Private (Pictures may not be displayed publicly…)
  - `style` (multi, min 0): the 9 style lines.
- Signing block, for every schema document:
  - drawn signature (PNG data URL, required, ≤ 200 KB);
  - printed legal name (required);
  - date of birth (required for `model_release`; signer must be 18+ on the signing date in the business timezone);
  - email (prefilled, required, valid);
  - today's date (auto);
  - an "I agree to sign this document electronically" checkbox (required).
- A contract snapshots `form_schema` (jsonb) at creation along with `contract_text`, so later code or template edits never change what was offered or signed.
- `/admin/templates` save for a schema-backed type rejects content missing any of its markers.

**Template text.**
- The PDF wording is seeded into `templates.model_release`, with the opening blank → `{{client_name}}`, the consent blanks → markers, and the signature lines removed (the signing block replaces them).
- The typo "oepn" is corrected to "open".
- Seeded only if the row still contains the existing placeholder (`PLACEHOLDER TEXT`); otherwise the owner's text is kept.

**Signing (`/sign/[id]`).**
- Schema documents render the text with field groups inline at their markers, then the signing block.
- Non-schema contracts keep today's typed-name flow, unchanged.
- The POST validates server-side against the *snapshotted* schema: a known option id per group, `single` exactly one, `multi` ≥ min, 18+ DOB, signature data URL shape and size, e-consent.
- It records `form_data` (answers + printed name + DOB + email), `signature_png`, `signer_name`, `signed_at`, `signer_ip`, `signer_user_agent`.
- Rate-limited by IP (`checkRateLimit`).
- Voided contracts can't be signed.
- After signing, the public page shows a confirmation plus the text and the client's choices. It never shows the DOB or signature image, because the link is a bearer secret. The signed PDF goes by email.

**Signed copy.**
- `lib/documents/pdf.ts` (new dependency `pdf-lib`) renders:
  - title, document text with each field group rendered as ☒/☐ lines in place;
  - signing block (signature image, printed name, DOB, email, date);
  - an audit footer (signed at, IP, contract id).
- After signing, both get an email with the PDF attached:
  - the client: "Your signed model release";
  - the owner (`BUSINESS.email`): "Model release signed — <name>, <session date>", consent choices summarized at the top.
- Email failures are logged, never undo the signature.
- The admin can download the PDF at any time: `GET /api/admin/contracts/[id]/pdf`, `requireAdmin`.

**Admin.**
- **Booking detail → Document panel** (only when the booking's type has a document or one exists):
  - status Not sent / Sent <date> / Signed <date> / Voided;
  - the consent summary when signed;
  - Download PDF, Send / Resend email (needs client email), Copy signing link;
  - **Void & resend**: marks `voided_at`, creates a fresh copy from the current template, and emails it.
  - A booking in a series shows the series' document.
- **Book client:** the checkbox described above.
- **Clients tab → Upcoming sessions:** "Release unsigned" tag on sessions whose type needs a document and has no signed, unvoided one.
- **Contracts dashboard:** shows schema documents with a link to their booking, and hides voided ones behind a "Show voided" toggle.
- **Appointment Types:** the "Document to send when booked" select.

**Reminders.** The 2-day session reminder, for a booking with an unsigned, unvoided document and a client email, appends a line with the signing link.

**Reschedules.**
- `reschedule_booking` v4 also runs `update contracts set booking_id = v_new.id where booking_id = v_old.id`.
- Admin time edits update in place, so nothing is needed there.

**Cancellation.** Canceling a booking voids its unsigned document; a signed one is kept as the record.

## Schema (appended to `supabase/schema.sql`, re-runnable; owner runs before deploy)

```sql
alter table appointment_types add column if not exists booking_document text;
alter table contracts alter column client_email drop not null;
alter table contracts add column if not exists booking_id uuid references bookings(id) on delete set null;
alter table contracts add column if not exists series_id uuid;
alter table contracts add column if not exists form_schema jsonb;
alter table contracts add column if not exists form_data jsonb;
alter table contracts add column if not exists signature_png text;
alter table contracts add column if not exists signer_user_agent text;
alter table contracts add column if not exists voided_at timestamptz;
create index if not exists contracts_booking_id_idx on contracts (booking_id);
create unique index if not exists contracts_one_active_per_booking
  on contracts (booking_id, template_type) where booking_id is not null and voided_at is null;
-- reschedule_booking v4 (v3 + contracts re-point)
-- model_release template seed: update ... where content like '%PLACEHOLDER TEXT%'
notify pgrst, 'reload schema';
```

## Out of scope

- Wedding and event contracts: later, as new schemas and templates on this system.
- ID upload: the release requires an in-person check.
- Countersignature by the owner.
- Legal review: the owner should have a lawyer review the wording and process.

## Testing

Vitest:
- schema / marker parsing (segments in order, unknown marker rejected);
- submission validation (every group rule, 18+ boundary on the birthday itself, signature size and shape, e-consent);
- consent summary text;
- template-marker check;
- "release unsigned" predicate;
- PDF render (returns a valid `%PDF` byte array of ≥1 page with and without a signature image).

Before merge: `npm test`, `npx tsc --noEmit`, `npm run lint`, `npm run build`.

Live check, after the SQL and deploy, using the owner's own email:
1. Set a test type to Model release.
2. Book it from admin.
3. Sign on a phone.
4. Confirm both emails and the PDFs.
5. Check the panel, Void & resend, and that a headshot booking sends nothing.
