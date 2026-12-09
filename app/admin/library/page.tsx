import type { Metadata } from "next";
import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { listLibrary } from "@/lib/mediaAssets";
import LibraryManager from "./LibraryManager";

export function generateMetadata(): Metadata {
  return { title: "Admin — Library" };
}

export default async function AdminLibraryPage() {
  if (!(await requireAdmin())) return null;
  let data: Awaited<ReturnType<typeof listLibrary>> | null = null;
  try {
    data = await listLibrary(getSupabaseClient());
  } catch (err) {
    console.error("Library load failed:", err);
  }
  return (
    <div className="mx-auto w-full max-w-6xl px-6 py-16 sm:px-10">
      <h1 className="mb-2 font-serif text-3xl italic text-foreground sm:text-4xl">Library</h1>
      <p className="mb-10 text-sm text-muted">
        Photos available for the site. Place them from Site photos; promote client photos from a gallery.
      </p>
      {data ? (
        <LibraryManager initialAssets={data.assets} usage={data.usage} />
      ) : (
        <p className="text-muted">The library couldn&rsquo;t be loaded right now.</p>
      )}
    </div>
  );
}
