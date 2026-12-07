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
  { label: "Galleries", href: "/admin/galleries", links: [] },
  {
    label: "Paperwork",
    href: "/admin/contracts",
    links: [
      { href: "/admin/contracts", label: "Contracts" },
      { href: "/admin/invoices", label: "Invoices" },
      { href: "/admin/templates", label: "Templates" },
    ],
  },
];

function isActive(pathname: string, href: string): boolean {
  return href === "/admin" ? pathname === "/admin" : pathname === href || pathname.startsWith(`${href}/`);
}

const LINK = "whitespace-nowrap text-xs uppercase tracking-[0.2em] transition-colors hover:text-foreground";

export default function AdminNav() {
  const pathname = usePathname() ?? "";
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
    </div>
  );
}
