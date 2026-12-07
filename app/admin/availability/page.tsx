import type { Metadata } from "next";
import AvailabilityOverviewClient from "./AvailabilityOverviewClient";
import { requireAdmin } from "@/lib/adminAccess";

export function generateMetadata(): Metadata {
  return { title: "Admin — Availability" };
}

export default async function AdminAvailabilityPage() {
  // The admin layout swaps in the login gate, but Next still renders this
  // page into the RSC payload — so every page must check access itself.
  if (!(await requireAdmin())) return null;
  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-16 sm:px-10">
      <div className="mb-10">
        <p className="mb-3 text-xs uppercase tracking-[0.3em] text-muted">Admin</p>
        <h1 className="font-serif text-4xl italic text-foreground">Availability</h1>
      </div>
      <AvailabilityOverviewClient />
    </div>
  );
}
