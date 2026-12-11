-- Gallery expiry reminder (2026-12-11): one email to the client about a
-- week before their gallery expires. Cleared when the expiry date changes.
alter table galleries add column if not exists expiry_reminder_sent_at timestamptz;

notify pgrst, 'reload schema';
