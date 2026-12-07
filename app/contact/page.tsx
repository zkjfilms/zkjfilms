import type { Metadata } from "next";
import Link from "next/link";
import JsonLd from "@/components/JsonLd";
import { breadcrumbJsonLd } from "@/lib/jsonLd";
import ContactForm from "./ContactForm";
import { getSessionTypeOptions } from "@/lib/sessionTypeOptions";
import { pageMetadata, BUSINESS } from "@/lib/seo";
import { OUTLINE_BUTTON } from "@/components/buttonStyles";

export function generateMetadata(): Metadata {
  return pageMetadata("contact");
}

// Session choices come from the live appointment types; refreshed every
// 5 minutes like /book.
export const revalidate = 300;

export default async function ContactPage() {
  const sessionTypes = await getSessionTypeOptions();
  return (
    <div className="mx-auto w-full max-w-2xl px-6 py-20 sm:px-10">
      <JsonLd data={breadcrumbJsonLd("contact")} />
      <header className="mb-12 text-center">
        <p className="mb-3 text-xs uppercase tracking-[0.3em] text-muted">
          Get In Touch
        </p>
        <h1 className="font-serif text-4xl italic leading-tight text-foreground sm:text-5xl">
          Let&rsquo;s <span className="text-accent">talk</span>.
        </h1>
        <p className="mt-5 text-muted">
          Interested in booking a session, or just want to talk through an
          idea before committing to anything? Reach out below &mdash; I read
          every message myself and typically respond within a day or two.
        </p>
      </header>

      <section id="booking" className="mb-16 scroll-mt-24 text-center">
        <p className="mb-3 text-xs uppercase tracking-[0.3em] text-muted">
          Schedule Online
        </p>
        <h2 className="mb-6 font-serif text-3xl italic text-foreground sm:text-4xl">
          Book a Session
        </h2>
        <p className="mx-auto mb-8 max-w-md text-muted">
          Pick a session type and an open time, and you&rsquo;ll get a
          confirmation by email right after.
        </p>
        <Link
          href="/book"
          className={`inline-block ${OUTLINE_BUTTON}`}
        >
          View Availability &amp; Book
        </Link>
      </section>

      <ContactForm sessionTypes={sessionTypes} />

      <p className="mt-12 text-center text-sm leading-relaxed text-muted">
        Based in Columbia, Missouri, working throughout Mid-Missouri. Studio
        sessions available by appointment &mdash; pricing for each session is
        on the{" "}
        <Link href="/book" className="text-accent hover:underline">
          booking page
        </Link>
        , and once we&rsquo;re talking, I&rsquo;ll walk you through location and
        what to expect.
        <br />
        If you&rsquo;d rather email directly, reach me at{" "}
        <a
          href={`mailto:${BUSINESS.email}`}
          className="text-accent hover:underline"
        >
          {BUSINESS.email}
        </a>
        .
      </p>
    </div>
  );
}
