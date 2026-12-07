import type { Metadata } from "next";
import Link from "next/link";
import { getSupabaseClient } from "@/lib/supabase";
import { formatDate } from "@/lib/format";
import { requireAdmin } from "@/lib/adminAccess";

// robots noindex is inherited from app/admin/layout.tsx.
export function generateMetadata(): Metadata {
  return { title: "Admin — Galleries" };
}

type GalleryRow = {
  slug: string;
  client_email: string | null;
  title: string;
  client_name: string;
  created_at: string;
  expires_at: string | null;
  archived_at: string | null;
};

// Date.now() has to stay inside this plain helper, not the component body
// — same purity rule as lib/gallery.ts.
function statusFor(gallery: GalleryRow): {
  label: string;
  tone: "neutral" | "warning" | "danger";
} {
  if (gallery.archived_at) {
    return { label: `Archived ${formatDate(gallery.archived_at)}`, tone: "warning" };
  }
  if (gallery.expires_at) {
    const isExpired = new Date(gallery.expires_at).getTime() < Date.now();
    return isExpired
      ? { label: `Expired ${formatDate(gallery.expires_at)}`, tone: "danger" }
      : { label: `Expires ${formatDate(gallery.expires_at)}`, tone: "neutral" };
  }
  return { label: "Never expires", tone: "neutral" };
}

type Filter = "all" | "live" | "expiring" | "expired" | "archived";

const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "live", label: "Live" },
  { key: "expiring", label: "Expiring in 14 days" },
  { key: "expired", label: "Expired" },
  { key: "archived", label: "Archived" },
];

// Plain helper so Date.now() stays out of the component body.
function matchesFilter(gallery: GalleryRow, filter: Filter): boolean {
  const now = Date.now();
  const expiresMs = gallery.expires_at ? new Date(gallery.expires_at).getTime() : null;
  const expired = expiresMs !== null && expiresMs < now;
  switch (filter) {
    case "all":
      return true;
    case "archived":
      return gallery.archived_at !== null;
    case "expired":
      return gallery.archived_at === null && expired;
    case "live":
      return gallery.archived_at === null && !expired;
    case "expiring":
      return (
        gallery.archived_at === null &&
        expiresMs !== null &&
        !expired &&
        expiresMs - now < 14 * 24 * 60 * 60 * 1000
      );
  }
}

const TONE_CLASSES = {
  neutral: "text-muted",
  warning: "text-accent",
  danger: "text-red-700",
} as const;

export default async function AdminGalleriesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  // The admin layout swaps in the login gate, but Next still renders this
  // page into the RSC payload — so every page must check access itself.
  if (!(await requireAdmin())) return null;
  const { status } = await searchParams;
  const filter: Filter = FILTERS.some((f) => f.key === status) ? (status as Filter) : "live";
  const supabase = getSupabaseClient();
  const { data: allGalleries, error } = await supabase
    .from("galleries")
    .select("slug, title, client_name, client_email, created_at, expires_at, archived_at")
    .order("created_at", { ascending: false });

  if (error) {
    console.error("Supabase gallery list failed:", error);
  }
  const galleries = (allGalleries ?? []).filter((g) => matchesFilter(g, filter));

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-16 sm:px-10">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="mb-3 text-xs uppercase tracking-[0.3em] text-muted">Admin</p>
          <h1 className="font-serif text-3xl italic text-foreground sm:text-4xl">Galleries</h1>
        </div>
        <Link
          href="/admin/galleries/new"
          className="border border-foreground px-6 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background"
        >
          New gallery
        </Link>
      </div>

      <nav className="mb-6 flex flex-wrap gap-x-6 gap-y-2" aria-label="Filter galleries">
        {FILTERS.map((f) => (
          <Link
            key={f.key}
            href={f.key === "live" ? "/admin/galleries" : `/admin/galleries?status=${f.key}`}
            aria-current={f.key === filter ? "page" : undefined}
            className={`text-xs uppercase tracking-[0.15em] underline-offset-4 ${
              f.key === filter ? "text-foreground underline" : "text-muted hover:text-foreground"
            }`}
          >
            {f.label} ({(allGalleries ?? []).filter((g) => matchesFilter(g, f.key)).length})
          </Link>
        ))}
      </nav>

      {galleries.length === 0 ? (
        <p className="text-muted">
          {error ? "Couldn't load galleries." : "No galleries here."}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs uppercase tracking-[0.15em] text-muted">
                <th className="py-3 pr-4 font-normal">Title</th>
                <th className="py-3 pr-4 font-normal">Client</th>
                <th className="py-3 pr-4 font-normal">Created</th>
                <th className="py-3 pr-4 font-normal">Status</th>
                <th className="py-3 font-normal">Client view</th>
              </tr>
            </thead>
            <tbody>
              {galleries.map((gallery) => {
                const status = statusFor(gallery);
                return (
                  <tr key={gallery.slug} className="border-b border-border/60">
                    <td className="py-3 pr-4 text-foreground">
                      <Link
                        href={`/admin/galleries/${gallery.slug}`}
                        className="underline-offset-4 hover:underline"
                      >
                        {gallery.title}
                      </Link>
                      <span className="block text-xs text-muted">/gallery/{gallery.slug}</span>
                    </td>
                    <td className="py-3 pr-4 text-muted">
                      {gallery.client_name}
                      {gallery.client_email && (
                        <span className="block text-xs">{gallery.client_email}</span>
                      )}
                    </td>
                    <td className="py-3 pr-4 text-muted">
                      {formatDate(gallery.created_at)}
                    </td>
                    <td className={`py-3 pr-4 ${TONE_CLASSES[status.tone]}`}>
                      {status.label}
                    </td>
                    <td className="py-3">
                      <Link
                        href={`/gallery/${gallery.slug}`}
                        target="_blank"
                        className="text-accent underline-offset-4 hover:underline"
                      >
                        Open &#8599;
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

    </div>
  );
}
