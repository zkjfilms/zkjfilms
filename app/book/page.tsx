import type { Metadata } from "next";
import Link from "next/link";
import { pageMetadata } from "@/lib/seo";
import JsonLd from "@/components/JsonLd";
import { breadcrumbJsonLd } from "@/lib/jsonLd";
import BookingFlow from "./BookingFlow";
import FaqAccordion from "@/components/FaqAccordion";
import { getFaqItems, type FaqItem } from "@/lib/faq";
import { fetchActiveAppointmentTypes } from "@/lib/availabilityQuery";
import type { AppointmentType } from "./AppointmentTypePicker";

// Pricing/duration in the "session-cost" teaser answer is pulled live from
// the same appointment_types data that powers the booking flow below (see
// lib/faq.ts). Revalidate periodically so an admin price change shows up
// here without a redeploy.
export const revalidate = 300;

const TEASER_FAQ_IDS = [
  "session-cost",
  "what-to-wear",
  "privacy-boudoir",
  "booking-window-reschedule",
];

export function generateMetadata(): Metadata {
  return pageMetadata("book");
}

export default async function BookPage() {
  const faqItems = await getFaqItems();
  // Rendered with the page (refreshed every 5 minutes) so session types show
  // instantly instead of after a client-side fetch. null = load failed;
  // the picker then fetches itself.
  let initialTypes: AppointmentType[] | null = null;
  try {
    initialTypes = (await fetchActiveAppointmentTypes()).map((t) => ({
      id: t.id,
      name: t.name,
      duration_minutes: t.duration_minutes,
      buffer_before_minutes: t.buffer_before_minutes,
      buffer_after_minutes: t.buffer_after_minutes,
      price_cents: t.price_cents,
      requires_payment: t.requires_payment,
      color: t.color,
      description: t.description ?? null,
      couples: !!t.couples,
    }));
  } catch (err) {
    console.error("Server-side appointment types failed:", err);
  }
  const teaserItems = TEASER_FAQ_IDS.map((id) =>
    faqItems.find((item) => item.id === id),
  ).filter((item): item is FaqItem => item !== undefined);

  return (
    <div className="mx-auto w-full max-w-2xl px-6 py-10 sm:px-10 sm:py-20">
      <JsonLd data={breadcrumbJsonLd("book")} />
      <header className="mb-8 text-center sm:mb-12">
        <p className="mb-3 text-xs uppercase tracking-[0.3em] text-muted">Schedule Online</p>
        <h1 className="font-serif text-3xl italic leading-tight text-foreground sm:text-5xl">
          Book a <span className="text-accent">session</span>.
        </h1>
        <p className="mt-3 text-sm text-muted sm:mt-5 sm:text-base">Pick a session type and an open time below. You&apos;ll get a confirmation by email right after.</p>
      </header>

      <BookingFlow initialTypes={initialTypes} />

      <section className="mt-16">
        <h2 className="mb-4 text-center font-serif text-xl italic text-foreground">
          Common questions
        </h2>
        <FaqAccordion items={teaserItems} />
        <p className="mt-4 text-center text-sm text-muted">
          <Link
            href="/faq"
            className="text-foreground underline decoration-border underline-offset-4 transition-colors hover:text-accent"
          >
            See all FAQs →
          </Link>
        </p>
      </section>
    </div>
  );
}
