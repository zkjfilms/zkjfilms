import type { Metadata } from "next";
import Link from "next/link";
import { OUTLINE_BUTTON } from "@/components/buttonStyles";

// Rendered (with a 404 status) when the page calls notFound().
export const metadata: Metadata = { title: "Gallery not found", robots: { index: false, follow: false } };

export default function NotFound() {
  return (
    <div className="mx-auto flex min-h-[70vh] w-full max-w-md flex-col items-center justify-center px-6 py-24 text-center sm:px-10">
      <p className="mb-3 text-xs uppercase tracking-[0.3em] text-muted">
        Private Gallery
      </p>
      <h1 className="font-serif text-3xl italic text-foreground sm:text-4xl">
        Gallery not found
      </h1>
      <p className="mt-4 text-muted">
        This link doesn&rsquo;t match an active gallery. Double-check the
        link, or get in touch if you think this is a mistake.
      </p>
      <Link
        href="/"
        className={`mt-8 ${OUTLINE_BUTTON}`}
      >
        Back to main site
      </Link>
    </div>
  );
}
