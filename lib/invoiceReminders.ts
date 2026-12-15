// Daily job: emails the one reminder each unpaid direct invoice is due for.
// Decisions are in lib/directInvoices.ts (reminderForInvoice / pickReminder).
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseClient } from "@/lib/supabase";
import {
  REMINDER_LABELS,
  addDaysToDate,
  reminderForInvoice,
  sumCents,
  type DirectMethod,
  type ReminderKind,
} from "@/lib/directInvoices";
import { businessToday } from "@/lib/directInvoiceStore";
import { getPaymentSettings } from "@/lib/paymentSettingsStore";
import { directMethodEmailLines } from "@/lib/paymentSettings";
import { sendInvoiceReminderEmail, sendOwnerNote } from "@/lib/email";
import { formatCents } from "@/lib/format";
import { SITE_URL } from "@/lib/seo";
import { withEmailRefs } from "@/lib/emailLog";

type ReminderRow = {
  id: string;
  client_name: string;
  client_email: string;
  invoice_number: string;
  due_date: string | null;
  created_at: string;
  hosted_invoice_url: string | null;
  payment_methods: DirectMethod[];
  invoice_line_items: { amount_cents: number }[];
  invoice_payments: { amount_cents: number }[];
  invoice_reminders: { kind: ReminderKind }[];
  invoice_payment_reports: { resolved_at: string | null }[];
};

export async function sendDueInvoiceReminders(
  supabase: SupabaseClient = getSupabaseClient(),
): Promise<{ checked: number; sent: number; failed: number }> {
  const today = businessToday();
  const { data, error } = await supabase
    .from("invoices")
    .select(
      "id, client_name, client_email, invoice_number, due_date, created_at, hosted_invoice_url, payment_methods, invoice_line_items(amount_cents), invoice_payments(amount_cents), invoice_reminders(kind), invoice_payment_reports(resolved_at)",
    )
    .eq("payment_provider", "direct")
    .eq("status", "open")
    .eq("auto_reminders", true)
    .not("due_date", "is", null)
    // Nothing fires earlier than 3 days before the due date.
    .lte("due_date", addDaysToDate(today, 3));
  if (error) throw error;
  const rows = (data ?? []) as ReminderRow[];
  if (rows.length === 0) return { checked: 0, sent: 0, failed: 0 };

  const settings = await getPaymentSettings(supabase);
  let sent = 0;
  let failed = 0;
  for (const inv of rows) {
    const totalCents = sumCents(inv.invoice_line_items);
    const paidCents = sumCents(inv.invoice_payments);
    const kind = reminderForInvoice({
      dueDate: inv.due_date,
      createdAt: inv.created_at,
      today,
      totalCents,
      paidCents,
      sent: inv.invoice_reminders.map((r) => r.kind),
      openReports: inv.invoice_payment_reports.filter((r) => r.resolved_at === null).length,
    });
    if (!kind || !inv.hosted_invoice_url || !inv.due_date) continue;

    // Claim first: the (invoice_id, kind) primary key turns an overlapping
    // run into a no-op instead of a second email.
    const { error: claimError } = await supabase.from("invoice_reminders").insert({ invoice_id: inv.id, kind });
    if (claimError) {
      if (claimError.code !== "23505") {
        console.error(`Reminder claim failed for invoice ${inv.id}:`, claimError);
        failed++;
      }
      continue;
    }

    const balanceCents = totalCents - paidCents;
    const dueDate = inv.due_date!;
    const invoiceUrl = inv.hosted_invoice_url!;
    const result = await withEmailRefs({ invoiceId: inv.id }, () =>
      sendInvoiceReminderEmail({
      clientName: inv.client_name,
      clientEmail: inv.client_email,
      invoiceNumber: inv.invoice_number,
      kind,
      balanceCents,
      dueDate,
      invoiceUrl,
      methodLines: directMethodEmailLines(inv.payment_methods, settings, inv.invoice_number),
    }),
    );
    if (!result.ok) {
      console.error(`Invoice reminder email failed for ${inv.id}:`, result.error);
      // Release the claim so tomorrow's run tries again.
      await supabase.from("invoice_reminders").delete().eq("invoice_id", inv.id).eq("kind", kind);
      failed++;
      continue;
    }
    sent++;
    const copy = await sendOwnerNote({
      subject: `${REMINDER_LABELS[kind]} sent — ${inv.invoice_number}`,
      lines: [
        `${REMINDER_LABELS[kind]} sent to ${inv.client_name} for ${inv.invoice_number}, ${formatCents(balanceCents)} outstanding.`,
      ],
      link: { label: "Invoices", url: `${SITE_URL}/admin/invoices` },
    });
    if (!copy.ok) console.error("Reminder owner copy failed:", copy.error);
  }
  return { checked: rows.length, sent, failed };
}
