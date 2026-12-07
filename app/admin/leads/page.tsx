import Link from "next/link";
import type { Metadata } from "next";
import { getSupabaseClient } from "@/lib/supabase";
import { formatBusinessDate, formatDate } from "@/lib/format";
import type { LeadStatus } from "@/lib/leads";
import LeadActions from "./LeadActions";
import AddLeadForm from "./AddLeadForm";
import { getSessionTypeOptions } from "@/lib/sessionTypeOptions";
import LeadRelease, { type LeadReleaseStatus } from "./LeadRelease";
import { requireAdmin } from "@/lib/adminAccess";
import { SITE_URL } from "@/lib/seo";
import { leadReleaseState, sameSigner } from "@/lib/documents/delivery";

// robots noindex is inherited from app/admin/layout.tsx.
export function generateMetadata(): Metadata {
  return { title: "Admin — Leads" };
}

type LeadRow = {
  id: string;
  name: string;
  email: string;
  session_type: string;
  message: string;
  status: LeadStatus;
  source: string;
  notes: string | null;
  created_at: string;
};

export default async function AdminLeadsPage() {
  // The admin layout swaps in the login gate, but Next still renders this
  // page into the RSC payload — so every page must check access itself.
  if (!(await requireAdmin())) return null;
  const supabase = getSupabaseClient();
  const { data: leads, error } = await supabase
    .from("leads")
    .select(
      "id, name, email, session_type, message, status, source, notes, created_at",
    )
    .order("created_at", { ascending: false });

  if (error) {
    console.error("Supabase leads list failed:", error);
  }

  // Model releases sent to these leads (matched by email; see LeadRelease).
  const emails = [...new Set((leads ?? []).map((l: LeadRow) => l.email.trim().toLowerCase()))];
  type ReleaseRow = {
    id: string;
    client_name: string;
    client_email: string | null;
    signed: boolean;
    signed_at: string | null;
    email_sent_at: string | null;
    created_at: string;
    booking_id: string | null;
    appointment_date: string | null;
  };
  let releases: ReleaseRow[] = [];
  let releasesFailed = false;
  if (emails.length > 0) {
    const { data, error: releaseError } = await supabase
      .from("contracts")
      .select("id, client_name, client_email, signed, signed_at, email_sent_at, created_at, booking_id, appointment_date")
      .eq("template_type", "model_release")
      .eq("signer_role", "primary")
      .is("voided_at", null)
      .not("form_schema", "is", null)
      .order("created_at", { ascending: false })
      .limit(1000);
    if (releaseError) {
      console.error("Leads: release lookup failed:", releaseError);
      releasesFailed = true;
    } else {
      const wanted = new Set(emails);
      releases = ((data ?? []) as ReleaseRow[]).filter((r) => wanted.has((r.client_email ?? "").trim().toLowerCase()));
    }
  }
  const now = new Date();
  function releaseFor(email: string, name: string): LeadReleaseStatus | null {
    const theirs = releases.filter((r) => sameSigner(r.client_name, name));
    const { open, signed } = leadReleaseState(theirs, email, now);
    const row = open ?? signed;
    if (!row) return null;
    return {
      id: row.id,
      signed: row.signed,
      sentOn: row.email_sent_at ? formatBusinessDate(row.email_sent_at) : null,
      signedOn: row.signed_at ? formatBusinessDate(row.signed_at) : null,
      booked: Boolean(row.booking_id),
    };
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-6 py-16 sm:px-10">
      <div className="mb-10">
        <p className="mb-3 text-xs uppercase tracking-[0.3em] text-muted">
          Admin
        </p>
        <h1 className="font-serif text-3xl italic text-foreground sm:text-4xl">
          Leads
        </h1>
      </div>

      <AddLeadForm sessionTypes={await getSessionTypeOptions()} />

      {!leads || leads.length === 0 ? (
        <p className="text-muted">
          {error ? "Couldn't load leads." : "No leads yet."}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[880px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs uppercase tracking-[0.15em] text-muted">
                <th className="py-3 pr-4 font-normal">Name</th>
                <th className="py-3 pr-4 font-normal">Email</th>
                <th className="py-3 pr-4 font-normal">Session</th>
                <th className="py-3 pr-4 font-normal">Message</th>
                <th className="py-3 pr-4 font-normal">Received</th>
                <th className="py-3 pr-4 font-normal">Source</th>
                <th className="py-3 font-normal">Status / Notes / Release</th>
              </tr>
            </thead>
            <tbody>
              {leads.map((lead: LeadRow) => (
                <tr key={lead.id} className="border-b border-border/60 align-top">
                  <td className="py-3 pr-4 text-foreground">
                    {lead.name}
                    {(lead.status === "new" || lead.status === "contacted") && (
                      <Link
                        href={`/admin/bookings/new?lead=${lead.id}`}
                        className="mt-1 block text-xs uppercase tracking-[0.15em] text-accent underline underline-offset-4"
                      >
                        Book
                      </Link>
                    )}
                  </td>
                  <td className="py-3 pr-4 text-muted">
                    <a
                      href={`mailto:${lead.email}`}
                      className="hover:text-foreground hover:underline"
                    >
                      {lead.email}
                    </a>
                  </td>
                  <td className="py-3 pr-4 text-muted">{lead.session_type}</td>
                  <td className="max-w-xs py-3 pr-4 text-muted">
                    {lead.message}
                  </td>
                  <td className="whitespace-nowrap py-3 pr-4 text-muted">
                    {formatDate(lead.created_at)}
                  </td>
                  <td className="py-3 pr-4 text-muted">
                    {lead.source === "manual" ? "Manual" : "Contact form"}
                  </td>
                  <td className="py-3">
                    <LeadActions
                      id={lead.id}
                      status={lead.status}
                      notes={lead.notes}
                    />
                    {!releasesFailed && (() => {
                      const release = releaseFor(lead.email, lead.name);
                      return (
                        <LeadRelease
                          leadId={lead.id}
                          email={lead.email}
                          release={release}
                          signUrl={release && !release.signed ? `${SITE_URL}/sign/${release.id}` : null}
                        />
                      );
                    })()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
