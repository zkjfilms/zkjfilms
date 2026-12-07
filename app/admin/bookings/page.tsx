import type { Metadata } from "next";
import Link from "next/link";
import { getSupabaseClient } from "@/lib/supabase";
import BookingList from "./BookingList";
import { requireAdmin } from "@/lib/adminAccess";

// robots noindex is inherited from app/admin/layout.tsx.
export function generateMetadata(): Metadata {
  return { title: "Admin — Bookings" };
}

export default async function AdminBookingsPage() {
  // The admin layout swaps in the login gate, but Next still renders this
  // page into the RSC payload — so every page must check access itself.
  if (!(await requireAdmin())) return null;
  const supabase = getSupabaseClient();
  const { data, error } = await supabase
    .from("appointment_types")
    .select("id, name")
    .order("name");
  if (error) console.error("Supabase appointment types failed:", error);

  return (
    <div className="mx-auto w-full max-w-6xl px-6 py-16 sm:px-10">
      <div className="mb-10 flex items-end justify-between gap-4">
        <div>
          <p className="mb-3 text-xs uppercase tracking-[0.3em] text-muted">Admin</p>
          <h1 className="font-serif text-3xl italic text-foreground sm:text-4xl">
            Bookings
          </h1>
        </div>
        <Link
          href="/admin/bookings/new"
          className="border border-foreground px-6 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background"
        >
          Book client
        </Link>
      </div>
      <BookingList types={data ?? []} />
    </div>
  );
}
