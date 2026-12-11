"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

// Six top-level groups; the active group's pages show as a second row.
const GROUPS: { label: string; href: string; links: { href: string; label: string }[] }[] = [
  { label: "Today", href: "/admin", links: [] },
  {
    label: "Bookings",
    href: "/admin/bookings",
    links: [
      { href: "/admin/bookings", label: "Bookings" },
      { href: "/admin/availability", label: "Availability" },
      { href: "/admin/appointment-types", label: "Session types" },
      { href: "/admin/discount-codes", label: "Discount codes" },
    ],
  },
  {
    label: "Clients",
    href: "/admin/clients",
    links: [
      { href: "/admin/clients", label: "Clients" },
      { href: "/admin/leads", label: "Leads" },
    ],
  },
  {
    label: "Galleries",
    href: "/admin/galleries",
    links: [
      { href: "/admin/galleries", label: "Client galleries" },
      { href: "/admin/library", label: "Library" },
      { href: "/admin/site-photos", label: "Site photos" },
    ],
  },
  {
    label: "Paperwork",
    href: "/admin/contracts",
    links: [
      { href: "/admin/contracts", label: "Contracts" },
      { href: "/admin/invoices", label: "Invoices" },
      { href: "/admin/payment-details", label: "Payment details" },
      { href: "/admin/templates", label: "Templates" },
    ],
  },
];

function isActive(pathname: string, href: string): boolean {
  return href === "/admin" ? pathname === "/admin" : pathname === href || pathname.startsWith(`${href}/`);
}

// Breadcrumb names for each admin section and for the kinds of page
// beneath one (a /new form or a single record).
const SECTION_LABELS: Record<string, string> = {
  bookings: "Bookings",
  availability: "Availability",
  "appointment-types": "Session types",
  "discount-codes": "Discount codes",
  clients: "Clients",
  leads: "Leads",
  galleries: "Galleries",
  library: "Library",
  "site-photos": "Site photos",
  contracts: "Contracts",
  invoices: "Invoices",
  "payment-details": "Payment details",
  templates: "Templates",
};
const RECORD_LABELS: Record<string, string> = {
  bookings: "Booking",
  clients: "Client",
  galleries: "Gallery",
};

function breadcrumbs(pathname: string): { href: string; label: string }[] {
  const parts = pathname.replace(/^\/admin\/?/, "").split("/").filter(Boolean);
  if (parts.length === 0) return [];
  const crumbs = [{ href: "/admin", label: "Today" }];
  const section = parts[0];
  crumbs.push({ href: `/admin/${section}`, label: SECTION_LABELS[section] ?? section });
  if (parts[1]) {
    crumbs.push({
      href: `/admin/${section}/${parts[1]}`,
      label: parts[1] === "new" ? "New" : (RECORD_LABELS[section] ?? "Details"),
    });
  }
  return crumbs;
}

const LINK = "whitespace-nowrap text-xs uppercase tracking-[0.2em] transition-colors hover:text-foreground";

export default function AdminNav() {
  const pathname = usePathname() ?? "";
  const crumbs = breadcrumbs(pathname);
  const activeGroup = GROUPS.find((g) => isActive(pathname, g.href) || g.links.some((l) => isActive(pathname, l.href)));

  return (
    <div className="border-b border-border">
      <nav className="mx-auto flex max-w-6xl gap-6 overflow-x-auto px-6 py-4 sm:px-10" aria-label="Admin">
        {GROUPS.map((group) => (
          <Link
            key={group.label}
            href={group.href}
            aria-current={group === activeGroup ? "page" : undefined}
            className={`${LINK} ${group === activeGroup ? "text-foreground" : "text-muted"}`}
          >
            {group.label}
          </Link>
        ))}
      </nav>
      {activeGroup && activeGroup.links.length > 0 && (
        <nav
          className="mx-auto flex max-w-6xl gap-5 overflow-x-auto px-6 pb-3 sm:px-10"
          aria-label={`${activeGroup.label} pages`}
        >
          {activeGroup.links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className={`${LINK} text-[11px] tracking-[0.15em] ${
                isActive(pathname, link.href) ? "text-accent" : "text-muted"
              }`}
            >
              {link.label}
            </Link>
          ))}
        </nav>
      )}
      {crumbs.length > 0 && (
        <nav
          aria-label="Breadcrumb"
          className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-2 gap-y-1 border-t border-border/60 px-6 py-2.5 text-xs text-muted sm:px-10"
        >
          <Link
            href={crumbs[crumbs.length - 2].href}
            aria-label={`Back to ${crumbs[crumbs.length - 2].label}`}
            className="mr-1 text-base leading-none text-foreground transition-colors hover:text-accent"
          >
            ←
          </Link>
          {crumbs.map((crumb, i) => {
            const last = i === crumbs.length - 1;
            return (
              <span key={crumb.href} className="flex items-center gap-2">
                {i > 0 && <span aria-hidden="true">›</span>}
                {last ? (
                  <span aria-current="page" className="text-foreground">{crumb.label}</span>
                ) : (
                  <Link href={crumb.href} className="transition-colors hover:text-foreground hover:underline">
                    {crumb.label}
                  </Link>
                )}
              </span>
            );
          })}
        </nav>
      )}
    </div>
  );
}
