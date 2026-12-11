import type { Metadata } from "next";

// Rendered (with a 404 status) when the page calls notFound().
export const metadata: Metadata = { title: "Contract not found", robots: { index: false, follow: false } };

export default function NotFound() {
  return (
    <div className="mx-auto flex min-h-[70vh] w-full max-w-md flex-col items-center justify-center px-6 py-24 text-center sm:px-10">
      <p className="mb-3 text-xs uppercase tracking-[0.3em] text-muted">
        Contract
      </p>
      <h1 className="font-serif text-3xl italic text-foreground sm:text-4xl">
        Not found
      </h1>
      <p className="mt-4 text-muted">
        This signing link doesn&rsquo;t match an active contract.
        Double-check the link, or contact the sender.
      </p>
    </div>
  );
}
