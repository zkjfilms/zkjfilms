import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { fetchBookingOptions, type BookingOption } from "@/lib/galleryAdmin";
import NewGalleryForm from "./NewGalleryForm";

export function generateMetadata(): Metadata {
  return { title: "Admin — New gallery" };
}

export default async function NewGalleryPage({
  searchParams,
}: {
  searchParams: Promise<{ booking?: string }>;
}) {
  // The admin layout swaps in the login gate, but Next still renders this
  // page into the RSC payload — so every page must check access itself.
  if (!(await requireAdmin())) return null;
  const { booking } = await searchParams;
  let bookings: BookingOption[] = [];
  try {
    bookings = await fetchBookingOptions(getSupabaseClient(), booking ?? null);
  } catch (err) {
    console.error("Failed to load bookings for new gallery:", err);
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-6 py-16 sm:px-10">
      <Link
        href="/admin/galleries"
        className="text-xs uppercase tracking-[0.2em] text-muted underline-offset-4 hover:underline"
      >
        &larr; All galleries
      </Link>
      <h1 className="mb-10 mt-3 font-serif text-3xl italic text-foreground sm:text-4xl">New gallery</h1>
      <NewGalleryForm bookings={bookings} initialBookingId={booking ?? ""} />
    </div>
  );
}
