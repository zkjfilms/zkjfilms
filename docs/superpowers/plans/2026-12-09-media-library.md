# Media Library + Site Photos Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the hardcoded site photos with an admin-managed media library. Photos are uploaded directly or promoted from client galleries, then placed into grid and fixed spots on the public pages.

**Architecture:**
- Two Supabase tables hold the data: `media_assets` (the library) and `media_placements` (which photo goes in which spot).
- A slot registry in code (`lib/siteSlots.ts`) defines every spot.
- Library files are processed with `sharp` and written to the public R2 bucket under `library/<uuid>.jpg`.
- Public pages read photos through `lib/sitePhotos.ts` and keep their existing `revalidate = 300` ISR. Admin saves call `revalidatePath` for the affected pages.
- Admin features follow the site's existing pattern: `/api/admin/*` route handlers guarded by `requireAdmin()`, plus `app/admin/*` pages.

**Tech Stack:** Next.js 16.3 App Router, Supabase (service-role client), Cloudflare R2 through `@aws-sdk/client-s3`, `sharp` 0.35, Vitest 3, Tailwind 4.

**Spec:** `docs/superpowers/specs/2026-12-09-media-library-design.md`

## Global Constraints

**Process**
- Next.js here has breaking changes. Read the relevant guide in `node_modules/next/dist/docs/` before writing route handlers, `revalidatePath` calls or async `generateMetadata` (see `AGENTS.md`).
- Run `npm test` and `npx tsc --noEmit` before every commit. Run `npm run lint` before the final commit of each task.
- Commit trailer, exactly: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`
- Never print or edit `.env.local`.
- Never run SQL against the database. The SQL has already been run by the owner.
- Never upload to R2 or hit Supabase from tests. Tests are pure, or use `sharp` on images made in memory.

**Access control**
- Every admin page's default export must start with `if (!(await requireAdmin())) return null;` before any `getSupabaseClient(`, `await params` or `await searchParams`. `tests/adminPageAuth.test.ts` enforces this.
- Every `/api/admin/*` handler must start with `if (!(await requireAdmin())) return Response.json({ error: "Unauthorized." }, { status: 401 });`

**Data rules**
- Categories, exactly: `headshots`, `creative_portraits`, `boudoir`, `music`, `general`.
- Library processing: `.rotate()`, resize to fit within **4096×4096** with `withoutEnlargement`, `.withIccProfile("srgb")`, `.jpeg({ quality: 85, mozjpeg: true })`. No other file data is kept.
- New library keys use exactly `library/<crypto.randomUUID()>.jpg`, uploaded with `CacheControl: "public, max-age=31536000, immutable"` and `ContentType: "image/jpeg"`.
- Incoming direct uploads go to the **private** bucket at `library-incoming/<uuid>/<filename>`. They are photos only (`.jpg .jpeg .png .webp .avif`), at most `MULTIPART_THRESHOLD` (96 MB), as a single signed PUT.
- Alt text is required (non-empty after trim) before a photo can be placed in any spot. The server enforces this, not just the UI.
- A missing release is confirmed by typing the client's name. `namesMatch(typed, galleries.client_name)` ignores capitalization and extra spaces, and the server re-checks it.
- Deleting a library photo only removes its R2 object when the key starts with `library/`. Migrated legacy keys (e.g. `hero.jpg`) are never deleted from R2.

---

## File Structure

**New lib files**
- `lib/siteSlots.ts`: the slot registry (keys, kind, label, page, default category, paths to refresh).
- `lib/mediaLibrary.ts`: pure helpers and types (categories, tags, shuffle/move/addToTop, focal point, upload check, `MediaAsset`).
- `lib/mediaProcessing.ts`: `processForLibrary()` (sharp).
- `lib/mediaStorage.ts`: public and private R2 object helpers for the library.
- `lib/mediaAssets.ts`: server data layer for the library (create, list, update, bulk, delete, usage).
- `lib/sitePhotoTypes.ts`: the `MasonryPhoto` and `FixedPhoto` types (client-safe).
- `lib/sitePhotos.ts`: public reads (`getGrid`, `getFixed`) plus pure mappers.
- `lib/sitePhotosSeed.ts`: today's hardcoded photo data, used only by the import.
- `lib/sitePhotosMigration.ts`: `planImport` (pure), `runImport` and `measurePublicImage`.
- `lib/releaseStatus.ts`: `resolveReleaseStatus` (pure) and `getReleaseStatus`.
- `lib/browserUpload.ts`: `putWithProgress` and `adminApi`, moved out of `GalleryUploader.tsx`.

**New API routes**
- `app/api/admin/library/uploads/route.ts`
- `app/api/admin/library/assets/route.ts`
- `app/api/admin/library/assets/[id]/route.ts`
- `app/api/admin/library/bulk/route.ts`
- `app/api/admin/site-photos/grid/route.ts`
- `app/api/admin/site-photos/fixed/route.ts`
- `app/api/admin/site-photos/import/route.ts`
- `app/api/admin/galleries/[slug]/promote/route.ts`

**New admin UI**
- `app/admin/library/page.tsx`, `LibraryManager.tsx`, `AssetPanel.tsx`, `LibraryUploader.tsx`
- `app/admin/site-photos/page.tsx`, `SitePhotosEditor.tsx`, `GridSlotEditor.tsx`, `FixedSlotEditor.tsx`, `AssetPicker.tsx`
- `app/admin/galleries/[slug]/PromotePanel.tsx`

**Modified**
- `supabase/schema.sql`, `lib/names.ts`, `lib/services.ts`, `lib/jsonLd.ts`, `lib/media.ts`
- `components/ServiceLandingPage.tsx`, `components/MasonryGallery.tsx`
- `app/page.tsx`, `app/about/page.tsx`, `app/{headshots,creative-portraits,boudoir,music}/page.tsx`
- `app/admin/AdminNav.tsx`
- `app/admin/galleries/[slug]/{page.tsx,GalleryPhotos.tsx,GalleryUploader.tsx}`
- `tests/galleryAlts.test.ts`, `tests/jsonLd.test.ts`
- `README.md`, `package.json`

**Deleted:** `lib/masonryPhotos.ts` (its arrays move into `lib/sitePhotosSeed.ts`), `scripts/uploadImage.mjs`.

**Tests (new):** `tests/siteSlots.test.ts`, `tests/mediaLibrary.test.ts`, `tests/mediaProcessing.test.ts`, `tests/mediaAssets.test.ts`, `tests/sitePhotos.test.ts`, `tests/sitePhotosMigration.test.ts`, `tests/releaseStatus.test.ts`. `tests/names.test.ts` gets extended.

---

# Phase 1: library, grids, import

### Task 1: Schema block + slot registry

**Files:**
- Modify: `supabase/schema.sql` (append at the end)
- Create: `lib/siteSlots.ts`, `lib/mediaLibrary.ts` (category constants only in this task; Task 2 adds the rest)
- Test: `tests/siteSlots.test.ts`

**Interfaces:**
- Produces:
  - `MEDIA_CATEGORIES`, `type MediaCategory`, `isMediaCategory(v: unknown): v is MediaCategory`, `CATEGORY_LABELS` (from `lib/mediaLibrary.ts`)
  - `SITE_SLOTS`, `type SlotDef`, `type SlotKey`, `type GridSlotKey`, `type FixedSlotKey`, `SITE_PAGES`
  - `getSlot(key: string): SlotDef | null`, `isGridSlot(key: string): key is GridSlotKey`, `isFixedSlot(key: string): key is FixedSlotKey`, `slotsByPage(): { page: SitePage; slots: SlotDef[] }[]`

- [ ] **Step 1: Append the SQL block to `supabase/schema.sql`**

The owner has already run this exact block. Append it verbatim, preceded by one blank line:

```sql
-- Media library + site photos (spec: docs/superpowers/specs/2026-12-09-media-library-design.md).
-- Safe to re-run: if-not-exists / create-or-replace throughout, nothing dropped.

create table if not exists media_assets (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  width int not null,
  height int not null,
  alt text not null default '',
  category text not null
    check (category in ('headshots', 'creative_portraits', 'boudoir', 'music', 'general')),
  tags text[] not null default '{}',
  source_gallery_id uuid references galleries(id) on delete set null,
  source_booking_id uuid references bookings(id) on delete set null,
  source_filename text,
  source_client_name text,
  release_override_at timestamptz,
  release_override_name text,
  created_at timestamptz not null default now()
);

create unique index if not exists media_assets_source_unique_idx
  on media_assets (source_gallery_id, source_filename)
  where source_gallery_id is not null;
create index if not exists media_assets_category_idx on media_assets (category);

alter table media_assets enable row level security;

create table if not exists media_placements (
  id uuid primary key default gen_random_uuid(),
  slot text not null,
  asset_id uuid not null references media_assets(id) on delete restrict,
  position int not null default 0,
  focal_x smallint not null default 50 check (focal_x between 0 and 100),
  focal_y smallint not null default 50 check (focal_y between 0 and 100),
  mobile_asset_id uuid references media_assets(id) on delete restrict,
  updated_at timestamptz not null default now()
);

create unique index if not exists media_placements_slot_asset_idx
  on media_placements (slot, asset_id);
create index if not exists media_placements_slot_position_idx
  on media_placements (slot, position);
create index if not exists media_placements_asset_idx on media_placements (asset_id);
create index if not exists media_placements_mobile_asset_idx
  on media_placements (mobile_asset_id) where mobile_asset_id is not null;

alter table media_placements enable row level security;

-- Replaces a grid slot's whole order in one transaction (last save wins,
-- never an interleaved mix). Position = index in p_asset_ids.
create or replace function set_grid_order(p_slot text, p_asset_ids uuid[])
returns void
language plpgsql
as $$
begin
  delete from media_placements where slot = p_slot;
  insert into media_placements (slot, asset_id, position)
  select p_slot, a.id, a.ord - 1
  from unnest(p_asset_ids) with ordinality as a(id, ord);
end;
$$;

-- Same reasoning as reschedule_booking's revoke: Postgres grants EXECUTE to
-- PUBLIC by default; only the service role (server-side) should call this.
revoke execute on function set_grid_order(text, uuid[]) from public, anon, authenticated;
```

- [ ] **Step 2: Write the failing test `tests/siteSlots.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { SITE_PAGES, SITE_SLOTS, getSlot, isFixedSlot, isGridSlot, slotsByPage } from "@/lib/siteSlots";
import { MEDIA_CATEGORIES, isMediaCategory } from "@/lib/mediaLibrary";

describe("slot registry", () => {
  it("has the twelve spots from the spec", () => {
    expect(SITE_SLOTS.map((s) => s.key)).toEqual([
      "hero:home", "hero:home-second", "card:home-boudoir",
      "banner:headshots", "grid:headshots",
      "banner:creative-portraits", "grid:creative-portraits",
      "banner:boudoir", "grid:boudoir",
      "banner:music", "grid:music",
      "about:portrait",
    ]);
  });

  it("keys are unique, kinds match prefixes, paths are non-empty", () => {
    expect(new Set(SITE_SLOTS.map((s) => s.key)).size).toBe(SITE_SLOTS.length);
    for (const s of SITE_SLOTS) {
      expect(s.kind).toBe(s.key.startsWith("grid:") ? "grid" : "fixed");
      expect(s.paths.length).toBeGreaterThan(0);
      s.paths.forEach((p) => expect(p.startsWith("/")).toBe(true));
      expect(isMediaCategory(s.category)).toBe(true);
      expect(SITE_PAGES).toContain(s.page);
    }
  });

  it("banners refresh both their service page and home (home cards use them)", () => {
    expect(getSlot("banner:music")?.paths).toEqual(["/music", "/"]);
    expect(getSlot("about:portrait")?.paths).toEqual(["/about"]);
  });

  it("type guards", () => {
    expect(isGridSlot("grid:boudoir")).toBe(true);
    expect(isGridSlot("hero:home")).toBe(false);
    expect(isFixedSlot("hero:home")).toBe(true);
    expect(isFixedSlot("grid:music")).toBe(false);
    expect(isFixedSlot("nope")).toBe(false);
    expect(getSlot("nope")).toBeNull();
  });

  it("groups by page in page order", () => {
    const groups = slotsByPage();
    expect(groups.map((g) => g.page)).toEqual([...SITE_PAGES]);
    expect(groups[0].slots.map((s) => s.key)).toEqual(["hero:home", "hero:home-second", "card:home-boudoir"]);
  });

  it("categories", () => {
    expect([...MEDIA_CATEGORIES]).toEqual(["headshots", "creative_portraits", "boudoir", "music", "general"]);
    expect(isMediaCategory("general")).toBe(true);
    expect(isMediaCategory("films")).toBe(false);
  });
});
```

- [ ] **Step 3: Run it and confirm it fails**

Run: `npx vitest run tests/siteSlots.test.ts`. Expected: FAIL, cannot resolve `@/lib/siteSlots`.

- [ ] **Step 4: Create `lib/mediaLibrary.ts` (categories only for now)**

```ts
// Pure rules and types for the site media library (spec:
// docs/superpowers/specs/2026-12-09-media-library-design.md). Safe to import
// from client components — no server-only imports here.

export const MEDIA_CATEGORIES = ["headshots", "creative_portraits", "boudoir", "music", "general"] as const;
export type MediaCategory = (typeof MEDIA_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<MediaCategory, string> = {
  headshots: "Headshots",
  creative_portraits: "Creative portraits",
  boudoir: "Boudoir",
  music: "Music",
  general: "General",
};

export function isMediaCategory(v: unknown): v is MediaCategory {
  return typeof v === "string" && (MEDIA_CATEGORIES as readonly string[]).includes(v);
}
```

- [ ] **Step 5: Create `lib/siteSlots.ts`**

```ts
// Every place on the public site that shows library photos. Slot keys are
// stored in media_placements.slot, so never rename one — add a new key and
// migrate instead. `paths` are revalidated after an admin save.
import type { MediaCategory } from "@/lib/mediaLibrary";

export const SITE_PAGES = ["Home", "Headshots", "Creative portraits", "Boudoir", "Music", "About"] as const;
export type SitePage = (typeof SITE_PAGES)[number];

export type SlotDef = {
  key: string;
  kind: "grid" | "fixed";
  label: string;
  page: SitePage;
  category: MediaCategory;
  paths: string[];
};

export const SITE_SLOTS = [
  { key: "hero:home", kind: "fixed", label: "Home — top image", page: "Home", category: "general", paths: ["/"] },
  { key: "hero:home-second", kind: "fixed", label: "Home — “The Work” image", page: "Home", category: "general", paths: ["/"] },
  { key: "card:home-boudoir", kind: "fixed", label: "Home — Boudoir card", page: "Home", category: "boudoir", paths: ["/"] },
  { key: "banner:headshots", kind: "fixed", label: "Headshots — banner", page: "Headshots", category: "headshots", paths: ["/headshots", "/"] },
  { key: "grid:headshots", kind: "grid", label: "Headshots — gallery", page: "Headshots", category: "headshots", paths: ["/headshots"] },
  { key: "banner:creative-portraits", kind: "fixed", label: "Creative portraits — banner", page: "Creative portraits", category: "creative_portraits", paths: ["/creative-portraits", "/"] },
  { key: "grid:creative-portraits", kind: "grid", label: "Creative portraits — gallery", page: "Creative portraits", category: "creative_portraits", paths: ["/creative-portraits"] },
  { key: "banner:boudoir", kind: "fixed", label: "Boudoir — banner", page: "Boudoir", category: "boudoir", paths: ["/boudoir", "/"] },
  { key: "grid:boudoir", kind: "grid", label: "Boudoir — gallery", page: "Boudoir", category: "boudoir", paths: ["/boudoir"] },
  { key: "banner:music", kind: "fixed", label: "Music — banner", page: "Music", category: "music", paths: ["/music", "/"] },
  { key: "grid:music", kind: "grid", label: "Music — gallery", page: "Music", category: "music", paths: ["/music"] },
  { key: "about:portrait", kind: "fixed", label: "About — portrait", page: "About", category: "general", paths: ["/about"] },
] as const satisfies readonly SlotDef[];

type Slot = (typeof SITE_SLOTS)[number];
export type SlotKey = Slot["key"];
export type GridSlotKey = Extract<Slot, { kind: "grid" }>["key"];
export type FixedSlotKey = Extract<Slot, { kind: "fixed" }>["key"];

export function getSlot(key: string): SlotDef | null {
  return (SITE_SLOTS as readonly SlotDef[]).find((s) => s.key === key) ?? null;
}

export function isGridSlot(key: string): key is GridSlotKey {
  return getSlot(key)?.kind === "grid";
}

export function isFixedSlot(key: string): key is FixedSlotKey {
  return getSlot(key)?.kind === "fixed";
}

export function slotsByPage(): { page: SitePage; slots: SlotDef[] }[] {
  return SITE_PAGES.map((page) => ({
    page,
    slots: (SITE_SLOTS as readonly SlotDef[]).filter((s) => s.page === page),
  }));
}
```

- [ ] **Step 6: Run the tests and typecheck**

Run: `npx vitest run tests/siteSlots.test.ts && npx tsc --noEmit`. Expected: PASS, no type errors.

- [ ] **Step 7: Commit**

```bash
git add supabase/schema.sql lib/siteSlots.ts lib/mediaLibrary.ts tests/siteSlots.test.ts
git commit -m "Add media library schema and site slot registry

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Pure library helpers + `namesMatch`

**Files:**
- Modify: `lib/mediaLibrary.ts`, `lib/names.ts`
- Test: `tests/mediaLibrary.test.ts`, `tests/names.test.ts` (extend)

**Interfaces:**
- Consumes: `MediaCategory` (Task 1); `checkUpload`, `extensionOf`, `PREVIEWABLE_EXTENSIONS` and `MULTIPART_THRESHOLD` from `lib/galleryUploads.ts`.
- Produces (all from `lib/mediaLibrary.ts`):
  - `type MediaAsset`, `MEDIA_ASSET_COLUMNS: string`, `hasAlt(a: { alt: string }): boolean`
  - `normalizeTags(input: string[]): string[]`, `applyTagEdit(tags: string[], add: string[], remove: string[]): string[]`
  - `shuffled<T>(items: readonly T[], random?: () => number): T[]`, `moveItem<T>(items: readonly T[], from: number, to: number): T[]`, `addToTop(ids: readonly string[], newIds: readonly string[]): string[]`
  - `clampFocal(n: unknown): number`, `focalToObjectPosition(x: number, y: number): string`
  - `checkLibraryUpload(filename: string, size: number): { ok: true; contentType: string } | { ok: false; reason: string }`
  - `namesMatch(typed: string, actual: string): boolean` (from `lib/names.ts`)

- [ ] **Step 1: Write the failing tests**

`tests/mediaLibrary.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  addToTop, applyTagEdit, checkLibraryUpload, clampFocal, focalToObjectPosition,
  hasAlt, moveItem, normalizeTags, shuffled,
} from "@/lib/mediaLibrary";

describe("tags", () => {
  it("normalizes: trims, lowercases, collapses spaces, dedupes, drops empties", () => {
    expect(normalizeTags(["  Studio ", "studio", "", "Black  And White", "BW"])).toEqual(["studio", "black and white", "bw"]);
  });
  it("caps tag length at 40 and count at 20", () => {
    expect(normalizeTags(["x".repeat(50)])).toEqual(["x".repeat(40)]);
    expect(normalizeTags(Array.from({ length: 30 }, (_, i) => `t${i}`))).toHaveLength(20);
  });
  it("applyTagEdit adds then removes, normalized", () => {
    expect(applyTagEdit(["studio", "bw"], ["Outdoor", "studio"], ["BW"])).toEqual(["studio", "outdoor"]);
  });
});

describe("ordering", () => {
  it("shuffled is a permutation and does not mutate", () => {
    const input = ["a", "b", "c", "d", "e"];
    const out = shuffled(input, () => 0.3);
    expect([...out].sort()).toEqual(input);
    expect(input).toEqual(["a", "b", "c", "d", "e"]);
  });
  it("shuffled with a fixed random is deterministic", () => {
    let i = 0;
    const seq = [0.9, 0.1, 0.5, 0.7];
    expect(shuffled(["a", "b", "c", "d", "e"], () => seq[i++ % seq.length])).toEqual(
      shuffled(["a", "b", "c", "d", "e"], (() => { let j = 0; return () => seq[j++ % seq.length]; })()),
    );
  });
  it("moveItem moves within bounds", () => {
    expect(moveItem(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    expect(moveItem(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    expect(moveItem(["a", "b", "c"], 1, 9)).toEqual(["a", "c", "b"]);
  });
  it("addToTop puts new ids first and drops duplicates", () => {
    expect(addToTop(["a", "b", "c"], ["x", "b"])).toEqual(["x", "b", "a", "c"]);
  });
});

describe("focal point", () => {
  it("clamps to an integer 0..100, default 50", () => {
    expect(clampFocal(12.6)).toBe(13);
    expect(clampFocal(-5)).toBe(0);
    expect(clampFocal(140)).toBe(100);
    expect(clampFocal("x")).toBe(50);
    expect(clampFocal(undefined)).toBe(50);
  });
  it("becomes a CSS object-position", () => {
    expect(focalToObjectPosition(58, 50)).toBe("58% 50%");
  });
});

describe("hasAlt", () => {
  it("requires non-whitespace alt", () => {
    expect(hasAlt({ alt: "  " })).toBe(false);
    expect(hasAlt({ alt: "A portrait" })).toBe(true);
  });
});

describe("checkLibraryUpload", () => {
  it("accepts photos up to 96 MB", () => {
    expect(checkLibraryUpload("a.JPG", 5_000_000)).toEqual({ ok: true, contentType: "image/jpeg" });
    expect(checkLibraryUpload("a.avif", 10)).toEqual({ ok: true, contentType: "image/avif" });
  });
  it("rejects videos, gifs, oversize and bad names", () => {
    expect(checkLibraryUpload("a.mp4", 10).ok).toBe(false);
    expect(checkLibraryUpload("a.gif", 10).ok).toBe(false);
    expect(checkLibraryUpload("a.jpg", 96 * 1024 * 1024 + 1).ok).toBe(false);
    expect(checkLibraryUpload("../a.jpg", 10).ok).toBe(false);
  });
});
```

Append to `tests/names.test.ts`, adding `namesMatch` to that file's existing import from `@/lib/names`:

```ts
describe("namesMatch", () => {
  it("ignores case and extra spaces", () => {
    expect(namesMatch("  jane   DOE ", "Jane Doe")).toBe(true);
  });
  it("rejects partial or empty matches", () => {
    expect(namesMatch("Jane", "Jane Doe")).toBe(false);
    expect(namesMatch("", "")).toBe(false);
    expect(namesMatch("   ", "Jane Doe")).toBe(false);
  });
});
```

- [ ] **Step 2: Run and confirm failure**

Run: `npx vitest run tests/mediaLibrary.test.ts tests/names.test.ts`. Expected: FAIL, missing exports.

- [ ] **Step 3: Implement. Append to `lib/mediaLibrary.ts`:**

```ts
import { MULTIPART_THRESHOLD, PREVIEWABLE_EXTENSIONS, checkUpload, extensionOf } from "@/lib/galleryUploads";

export type MediaAsset = {
  id: string;
  key: string;
  width: number;
  height: number;
  alt: string;
  category: MediaCategory;
  tags: string[];
  source_gallery_id: string | null;
  source_booking_id: string | null;
  source_filename: string | null;
  source_client_name: string | null;
  release_override_at: string | null;
  release_override_name: string | null;
  created_at: string;
};

export const MEDIA_ASSET_COLUMNS =
  "id, key, width, height, alt, category, tags, source_gallery_id, source_booking_id, source_filename, source_client_name, release_override_at, release_override_name, created_at";

export function hasAlt(a: { alt: string }): boolean {
  return a.alt.trim().length > 0;
}

const MAX_TAG_LENGTH = 40;
const MAX_TAGS = 20;

export function normalizeTags(input: string[]): string[] {
  const out: string[] = [];
  for (const raw of input) {
    const tag = raw.trim().replace(/\s+/g, " ").toLowerCase().slice(0, MAX_TAG_LENGTH).trim();
    if (tag && !out.includes(tag)) out.push(tag);
    if (out.length === MAX_TAGS) break;
  }
  return out;
}

export function applyTagEdit(tags: string[], add: string[], remove: string[]): string[] {
  const removeSet = new Set(normalizeTags(remove));
  return normalizeTags([...tags, ...add]).filter((t) => !removeSet.has(t));
}

// Fisher–Yates; `random` is injectable for tests.
export function shuffled<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const out = [...items];
  const target = Math.max(0, Math.min(out.length - 1, to));
  const [item] = out.splice(from, 1);
  out.splice(target, 0, item);
  return out;
}

export function addToTop(ids: readonly string[], newIds: readonly string[]): string[] {
  const fresh = [...new Set(newIds)];
  return [...fresh, ...ids.filter((id) => !fresh.includes(id))];
}

export function clampFocal(n: unknown): number {
  const v = typeof n === "number" ? n : Number.NaN;
  if (!Number.isFinite(v)) return 50;
  return Math.max(0, Math.min(100, Math.round(v)));
}

export function focalToObjectPosition(x: number, y: number): string {
  return `${x}% ${y}%`;
}

const LIBRARY_EXTENSIONS = new Set([...PREVIEWABLE_EXTENSIONS]);

export function checkLibraryUpload(
  filename: string,
  size: number,
): { ok: true; contentType: string } | { ok: false; reason: string } {
  const check = checkUpload(filename, size);
  if (!check.ok) return check;
  if (!LIBRARY_EXTENSIONS.has(extensionOf(filename))) {
    return { ok: false, reason: "Library takes JPG, PNG, WebP or AVIF photos." };
  }
  if (size > MULTIPART_THRESHOLD) return { ok: false, reason: "Larger than 96 MB." };
  return { ok: true, contentType: check.contentType };
}
```

Move the new `import` line to the top of the file, directly under the header comment, so all imports come first.

Append to `lib/names.ts`:

```ts
function normalizeForMatch(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");
}

/** True when a typed confirmation is the same name, ignoring case and spacing. */
export function namesMatch(typed: string, actual: string): boolean {
  const a = normalizeForMatch(typed);
  return a.length > 0 && a === normalizeForMatch(actual);
}
```

- [ ] **Step 4: Run tests and typecheck**

Run: `npx vitest run tests/mediaLibrary.test.ts tests/names.test.ts && npx tsc --noEmit`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/mediaLibrary.ts lib/names.ts tests/mediaLibrary.test.ts tests/names.test.ts
git commit -m "Add media library helpers and name matching

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Image processing + library storage

**Files:**
- Create: `lib/mediaProcessing.ts`, `lib/mediaStorage.ts`
- Test: `tests/mediaProcessing.test.ts`

**Interfaces:**
- Consumes: `getR2Client()` from `lib/r2.ts`, `requireEnv` from `lib/env.ts`.
- Produces:
  - `LIBRARY_MAX_EDGE = 4096`, `LIBRARY_JPEG_QUALITY = 85`
  - `processForLibrary(input: Buffer): Promise<{ body: Buffer; width: number; height: number }>`
  - From `lib/mediaStorage.ts`: `newLibraryKey(): string`, `isLibraryKey(key: string): boolean`, `newIncomingKey(filename: string): string`, `isIncomingKey(key: string): boolean`, `putLibraryObject(key: string, body: Buffer): Promise<void>`, `deleteLibraryObject(key: string): Promise<void>`, `createIncomingUploadUrl(key: string, contentType: string): Promise<string>`, `readPrivateObject(key: string): Promise<Buffer>`, `deletePrivateObject(key: string): Promise<void>`

- [ ] **Step 1: Write the failing test `tests/mediaProcessing.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { LIBRARY_MAX_EDGE, processForLibrary } from "@/lib/mediaProcessing";
import { isIncomingKey, isLibraryKey, newIncomingKey, newLibraryKey } from "@/lib/mediaStorage";

function solid(width: number, height: number) {
  return sharp({ create: { width, height, channels: 3, background: "#808080" } });
}

describe("processForLibrary", () => {
  it("strips EXIF including GPS (synthetic image — never real photos)", async () => {
    const input = await solid(300, 200)
      .withExif({
        IFD0: { Artist: "Test Artist" },
        IFD3: { GPSLatitudeRef: "N", GPSLatitude: "38/1 57/1 0/1" },
      })
      .jpeg()
      .toBuffer();
    expect((await sharp(input).metadata()).exif).toBeDefined();
    const out = await processForLibrary(input);
    const meta = await sharp(out.body).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.format).toBe("jpeg");
  });

  it("caps the long edge at 4096", async () => {
    const out = await processForLibrary(await solid(5000, 2500).png().toBuffer());
    expect(LIBRARY_MAX_EDGE).toBe(4096);
    expect(out.width).toBe(4096);
    expect(out.height).toBe(2048);
  });

  it("never enlarges small images", async () => {
    const out = await processForLibrary(await solid(200, 100).jpeg().toBuffer());
    expect([out.width, out.height]).toEqual([200, 100]);
  });

  it("applies the camera rotation before dropping it", async () => {
    const rotated = await solid(200, 100).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const out = await processForLibrary(rotated);
    expect([out.width, out.height]).toEqual([100, 200]);
    expect((await sharp(out.body).metadata()).orientation).toBeUndefined();
  });
});

describe("library keys", () => {
  it("library keys are library/<uuid>.jpg", () => {
    const key = newLibraryKey();
    expect(key).toMatch(/^library\/[0-9a-f-]{36}\.jpg$/);
    expect(isLibraryKey(key)).toBe(true);
    expect(isLibraryKey("hero.jpg")).toBe(false);
  });
  it("incoming keys are library-incoming/<uuid>/<filename>", () => {
    const key = newIncomingKey("IMG 1.jpg");
    expect(key).toMatch(/^library-incoming\/[0-9a-f-]{36}\/IMG 1\.jpg$/);
    expect(isIncomingKey(key)).toBe(true);
    expect(isIncomingKey("galleries/x/IMG.jpg")).toBe(false);
    expect(isIncomingKey("library-incoming/../galleries/x.jpg")).toBe(false);
  });
});
```

- [ ] **Step 2: Run and confirm failure**

Run: `npx vitest run tests/mediaProcessing.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 3: Create `lib/mediaProcessing.ts`**

```ts
// One pipeline for every photo entering the site media library (direct
// upload or promotion from a client gallery). sharp drops all metadata by
// default; withIccProfile keeps only the colour profile, so GPS, camera
// serials and the like never reach the public bucket. 4096 keeps the
// full-bleed home heroes sharp (they request a 3840w variant).
import sharp from "sharp";

export const LIBRARY_MAX_EDGE = 4096;
export const LIBRARY_JPEG_QUALITY = 85;

export async function processForLibrary(
  input: Buffer,
): Promise<{ body: Buffer; width: number; height: number }> {
  const { data, info } = await sharp(input)
    .rotate()
    .resize({ width: LIBRARY_MAX_EDGE, height: LIBRARY_MAX_EDGE, fit: "inside", withoutEnlargement: true })
    .withIccProfile("srgb")
    .jpeg({ quality: LIBRARY_JPEG_QUALITY, mozjpeg: true })
    .toBuffer({ resolveWithObject: true });
  return { body: data, width: info.width, height: info.height };
}
```

- [ ] **Step 4: Create `lib/mediaStorage.ts`**

```ts
// R2 objects for the site media library. Processed photos live in the
// PUBLIC bucket (zkjfilms-public, see lib/media.ts) under library/; raw
// direct uploads wait in the PRIVATE gallery bucket under library-incoming/
// until processed (an R2 lifecycle rule deletes leftovers after a day).
import { randomUUID } from "node:crypto";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { requireEnv } from "@/lib/env";
import { getR2Client } from "@/lib/r2";

const INCOMING_URL_EXPIRY_SECONDS = 60 * 60;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const LIBRARY_KEY = new RegExp(`^library/${UUID}\\.jpg$`);
const INCOMING_KEY = new RegExp(`^library-incoming/${UUID}/[^/\\\\\\u0000-\\u001f]+$`);

function getPublicR2Client(): S3Client {
  return new S3Client({
    region: "auto",
    endpoint: requireEnv("R2_ENDPOINT"),
    credentials: {
      accessKeyId: requireEnv("R2_PUBLIC_ACCESS_KEY_ID"),
      secretAccessKey: requireEnv("R2_PUBLIC_SECRET_ACCESS_KEY"),
    },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
}

function publicBucket(): string {
  return requireEnv("R2_PUBLIC_BUCKET_NAME");
}

function privateBucket(): string {
  return requireEnv("R2_BUCKET_NAME");
}

export function newLibraryKey(): string {
  return `library/${randomUUID()}.jpg`;
}

export function isLibraryKey(key: string): boolean {
  return LIBRARY_KEY.test(key);
}

export function newIncomingKey(filename: string): string {
  return `library-incoming/${randomUUID()}/${filename}`;
}

export function isIncomingKey(key: string): boolean {
  return INCOMING_KEY.test(key) && !key.includes("..");
}

export async function putLibraryObject(key: string, body: Buffer): Promise<void> {
  await getPublicR2Client().send(
    new PutObjectCommand({
      Bucket: publicBucket(),
      Key: key,
      Body: body,
      ContentType: "image/jpeg",
      CacheControl: "public, max-age=31536000, immutable",
    }),
  );
}

export async function deleteLibraryObject(key: string): Promise<void> {
  await getPublicR2Client().send(new DeleteObjectCommand({ Bucket: publicBucket(), Key: key }));
}

export async function createIncomingUploadUrl(key: string, contentType: string): Promise<string> {
  return getSignedUrl(
    getR2Client(),
    new PutObjectCommand({ Bucket: privateBucket(), Key: key, ContentType: contentType }),
    { expiresIn: INCOMING_URL_EXPIRY_SECONDS },
  );
}

export async function readPrivateObject(key: string): Promise<Buffer> {
  const res = await getR2Client().send(new GetObjectCommand({ Bucket: privateBucket(), Key: key }));
  if (!res.Body) throw new Error(`Object not found: ${key}`);
  return Buffer.from(await res.Body.transformToByteArray());
}

export async function deletePrivateObject(key: string): Promise<void> {
  await getR2Client().send(new DeleteObjectCommand({ Bucket: privateBucket(), Key: key }));
}
```

- [ ] **Step 5: Run tests and typecheck**

Run: `npx vitest run tests/mediaProcessing.test.ts && npx tsc --noEmit`. Expected: PASS.

If sharp's `withExif` won't write `IFD3` (the GPS block) in this version, drop the `IFD3` entry and keep the `IFD0` Artist. The assertion that matters is "EXIF present before, absent after." Note the change in your report.

- [ ] **Step 6: Commit**

```bash
git add lib/mediaProcessing.ts lib/mediaStorage.ts tests/mediaProcessing.test.ts
git commit -m "Add library image processing and R2 storage helpers

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Library data layer

**Files:**
- Create: `lib/mediaAssets.ts`
- Test: `tests/mediaAssets.test.ts`

**Interfaces:**
- Consumes: `processForLibrary` (Task 3); `newLibraryKey`, `putLibraryObject`, `deleteLibraryObject`, `isLibraryKey` (Task 3); `MediaAsset`, `MEDIA_ASSET_COLUMNS`, `MediaCategory`, `normalizeTags`, `applyTagEdit` (Tasks 1–2); `getSlot` (Task 1).
- Produces:
  - `type AssetSource = { galleryId: string; bookingId: string | null; filename: string; clientName: string; overrideName: string | null }`
  - `createLibraryAsset(supabase, input: { original: Buffer; category: MediaCategory; alt?: string; tags?: string[]; source?: AssetSource }): Promise<MediaAsset>`. It throws on failure. A duplicate gallery photo throws an error whose `code === "23505"`.
  - `listLibrary(supabase): Promise<{ assets: MediaAsset[]; usage: Record<string, string[]> }>`. Usage maps an asset id to slot labels.
  - `usageByAsset(rows: { slot: string; asset_id: string; mobile_asset_id: string | null }[]): Record<string, string[]>` (pure)
  - `updateLibraryAsset(supabase, id: string, patch: { alt?: string; category?: MediaCategory; tags?: string[] }): Promise<MediaAsset | null>`
  - `bulkEditAssets(supabase, ids: string[], edit: { category?: MediaCategory; addTags?: string[]; removeTags?: string[] }): Promise<number>`
  - `deleteLibraryAsset(supabase, id: string): Promise<{ ok: true } | { ok: false; usedIn: string[] } | { ok: false; notFound: true }>`

- [ ] **Step 1: Write the failing test `tests/mediaAssets.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { usageByAsset } from "@/lib/mediaAssets";

describe("usageByAsset", () => {
  it("maps each asset to the labels of the spots using it, incl. as a phone image", () => {
    const usage = usageByAsset([
      { slot: "grid:headshots", asset_id: "a", mobile_asset_id: null },
      { slot: "banner:headshots", asset_id: "b", mobile_asset_id: "a" },
      { slot: "hero:home", asset_id: "a", mobile_asset_id: null },
    ]);
    expect(usage).toEqual({
      a: ["Headshots — gallery", "Headshots — banner (phone)", "Home — top image"],
      b: ["Headshots — banner"],
    });
  });
  it("labels unknown slots by key", () => {
    expect(usageByAsset([{ slot: "old:thing", asset_id: "z", mobile_asset_id: null }])).toEqual({ z: ["old:thing"] });
  });
});
```

- [ ] **Step 2: Run and confirm failure**

Run: `npx vitest run tests/mediaAssets.test.ts`. Expected: FAIL.

- [ ] **Step 3: Create `lib/mediaAssets.ts`**

```ts
// Server-side data layer for the site media library. Every new photo goes
// through createLibraryAsset: process → upload → insert, deleting the
// uploaded object if the insert fails so no orphan files are left behind.
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  MEDIA_ASSET_COLUMNS, applyTagEdit, normalizeTags,
  type MediaAsset, type MediaCategory,
} from "@/lib/mediaLibrary";
import { processForLibrary } from "@/lib/mediaProcessing";
import { deleteLibraryObject, isLibraryKey, newLibraryKey, putLibraryObject } from "@/lib/mediaStorage";
import { getSlot } from "@/lib/siteSlots";

export type AssetSource = {
  galleryId: string;
  bookingId: string | null;
  filename: string;
  clientName: string;
  overrideName: string | null;
};

export async function createLibraryAsset(
  supabase: SupabaseClient,
  input: { original: Buffer; category: MediaCategory; alt?: string; tags?: string[]; source?: AssetSource },
): Promise<MediaAsset> {
  const processed = await processForLibrary(input.original);
  const key = newLibraryKey();
  await putLibraryObject(key, processed.body);
  const s = input.source;
  const { data, error } = await supabase
    .from("media_assets")
    .insert({
      key,
      width: processed.width,
      height: processed.height,
      alt: (input.alt ?? "").trim(),
      category: input.category,
      tags: normalizeTags(input.tags ?? []),
      source_gallery_id: s?.galleryId ?? null,
      source_booking_id: s?.bookingId ?? null,
      source_filename: s?.filename ?? null,
      source_client_name: s?.clientName ?? null,
      release_override_at: s?.overrideName ? new Date().toISOString() : null,
      release_override_name: s?.overrideName ?? null,
    })
    .select(MEDIA_ASSET_COLUMNS)
    .single();
  if (error || !data) {
    await deleteLibraryObject(key).catch((err) => console.error("Orphan library object cleanup failed:", key, err));
    throw error ?? new Error("Library insert returned no row.");
  }
  return data as MediaAsset;
}

export function usageByAsset(
  rows: { slot: string; asset_id: string; mobile_asset_id: string | null }[],
): Record<string, string[]> {
  const usage: Record<string, string[]> = {};
  const add = (id: string, label: string) => (usage[id] ??= []).push(label);
  for (const r of rows) {
    const label = getSlot(r.slot)?.label ?? r.slot;
    add(r.asset_id, label);
    if (r.mobile_asset_id) add(r.mobile_asset_id, `${label} (phone)`);
  }
  return usage;
}

export async function listLibrary(
  supabase: SupabaseClient,
): Promise<{ assets: MediaAsset[]; usage: Record<string, string[]> }> {
  const [assets, placements] = await Promise.all([
    supabase.from("media_assets").select(MEDIA_ASSET_COLUMNS).order("created_at", { ascending: false }),
    supabase.from("media_placements").select("slot, asset_id, mobile_asset_id"),
  ]);
  if (assets.error) throw assets.error;
  if (placements.error) throw placements.error;
  return { assets: (assets.data ?? []) as MediaAsset[], usage: usageByAsset(placements.data ?? []) };
}

export async function updateLibraryAsset(
  supabase: SupabaseClient,
  id: string,
  patch: { alt?: string; category?: MediaCategory; tags?: string[] },
): Promise<MediaAsset | null> {
  const update: Record<string, unknown> = {};
  if (patch.alt !== undefined) update.alt = patch.alt.trim();
  if (patch.category !== undefined) update.category = patch.category;
  if (patch.tags !== undefined) update.tags = normalizeTags(patch.tags);
  const { data, error } = await supabase
    .from("media_assets")
    .update(update)
    .eq("id", id)
    .select(MEDIA_ASSET_COLUMNS)
    .maybeSingle();
  if (error) throw error;
  return (data as MediaAsset | null) ?? null;
}

export async function bulkEditAssets(
  supabase: SupabaseClient,
  ids: string[],
  edit: { category?: MediaCategory; addTags?: string[]; removeTags?: string[] },
): Promise<number> {
  const { data, error } = await supabase.from("media_assets").select("id, tags").in("id", ids);
  if (error) throw error;
  const rows = (data ?? []) as { id: string; tags: string[] }[];
  for (const row of rows) {
    const update: Record<string, unknown> = {};
    if (edit.category) update.category = edit.category;
    if (edit.addTags?.length || edit.removeTags?.length) {
      update.tags = applyTagEdit(row.tags, edit.addTags ?? [], edit.removeTags ?? []);
    }
    const res = await supabase.from("media_assets").update(update).eq("id", row.id);
    if (res.error) throw res.error;
  }
  return rows.length;
}

export async function deleteLibraryAsset(
  supabase: SupabaseClient,
  id: string,
): Promise<{ ok: true } | { ok: false; usedIn: string[] } | { ok: false; notFound: true }> {
  const { data: asset, error } = await supabase.from("media_assets").select("id, key").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!asset) return { ok: false, notFound: true };
  const { data: placements, error: pErr } = await supabase
    .from("media_placements")
    .select("slot, asset_id, mobile_asset_id")
    .or(`asset_id.eq.${id},mobile_asset_id.eq.${id}`);
  if (pErr) throw pErr;
  const usedIn = usageByAsset(placements ?? [])[id] ?? [];
  if (usedIn.length > 0) return { ok: false, usedIn };
  const del = await supabase.from("media_assets").delete().eq("id", id);
  if (del.error) {
    // 23503 = foreign key violation: placed between our check and the delete.
    if (del.error.code === "23503") return { ok: false, usedIn: ["a spot on the site"] };
    throw del.error;
  }
  // Migrated legacy keys (hero.jpg, headshots/…) are left in the bucket.
  if (isLibraryKey(asset.key)) {
    await deleteLibraryObject(asset.key).catch((err) => console.error("Library object delete failed:", asset.key, err));
  }
  return { ok: true };
}
```

The `id` passed to `.or(...)` must already be checked with `isUuid` by the caller, since it's interpolated into a PostgREST filter. Every route in Task 7 checks it.

- [ ] **Step 4: Run tests and typecheck**

Run: `npx vitest run tests/mediaAssets.test.ts && npx tsc --noEmit`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/mediaAssets.ts tests/mediaAssets.test.ts
git commit -m "Add media library data layer

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Public photo reads

**Files:**
- Create: `lib/sitePhotoTypes.ts`, `lib/sitePhotos.ts`
- Modify: `lib/masonryPhotos.ts` (replace the local `MasonryPhoto` type with a re-export), `components/MasonryGallery.tsx` (type import)
- Test: `tests/sitePhotos.test.ts`

**Interfaces:**
- Consumes: `publicImageUrl` from `lib/media.ts`; `focalToObjectPosition` (Task 2); `GridSlotKey` and `FixedSlotKey` (Task 1).
- Produces:
  - `type MasonryPhoto = { key: string; width: number; height: number; alt: string; src: string }` (unchanged shape)
  - `type FixedPhoto = { key: string; src: string; alt: string; width: number; height: number; focal: { x: number; y: number }; objectPosition: string; mobile: { src: string; alt: string; width: number; height: number } | null }`
  - `toMasonryPhotos(rows: GridRow[]): MasonryPhoto[]`, `toFixedPhoto(row: FixedRow): FixedPhoto`
  - `getGrid(slot: GridSlotKey): Promise<MasonryPhoto[]>`, `getFixed(slot: FixedSlotKey): Promise<FixedPhoto | null>`. Both throw on a database error so ISR keeps serving the last good page.

- [ ] **Step 1: Write the failing test `tests/sitePhotos.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { toFixedPhoto, toMasonryPhotos } from "@/lib/sitePhotos";
import { PUBLIC_IMAGES_BASE_URL } from "@/lib/media";

const a = (key: string, alt = `alt ${key}`) => ({ key, width: 100, height: 150, alt });

describe("toMasonryPhotos", () => {
  it("orders by position and builds public URLs", () => {
    const out = toMasonryPhotos([
      { position: 1, asset: a("library/b.jpg") },
      { position: 0, asset: a("library/a.jpg") },
    ]);
    expect(out.map((p) => p.key)).toEqual(["library/a.jpg", "library/b.jpg"]);
    expect(out[0]).toEqual({ key: "library/a.jpg", width: 100, height: 150, alt: "alt library/a.jpg", src: `${PUBLIC_IMAGES_BASE_URL}/library/a.jpg` });
  });
  it("skips rows whose asset failed to join", () => {
    expect(toMasonryPhotos([{ position: 0, asset: null }])).toEqual([]);
  });
});

describe("toFixedPhoto", () => {
  it("maps focal point and optional phone image", () => {
    const out = toFixedPhoto({ focal_x: 58, focal_y: 20, asset: a("hero.jpg"), mobile: a("mobile/hero.jpg") });
    expect(out.objectPosition).toBe("58% 20%");
    expect(out.focal).toEqual({ x: 58, y: 20 });
    expect(out.mobile).toEqual({ src: `${PUBLIC_IMAGES_BASE_URL}/mobile/hero.jpg`, alt: "alt mobile/hero.jpg", width: 100, height: 150 });
  });
  it("mobile is null when not set", () => {
    expect(toFixedPhoto({ focal_x: 50, focal_y: 50, asset: a("x.jpg"), mobile: null }).mobile).toBeNull();
  });
});
```

- [ ] **Step 2: Run and confirm failure**

Run: `npx vitest run tests/sitePhotos.test.ts`. Expected: FAIL.

- [ ] **Step 3: Create `lib/sitePhotoTypes.ts`**

```ts
// Photo shapes the public pages render. Client-safe (types only).

export type MasonryPhoto = {
  key: string;
  width: number;
  height: number;
  alt: string;
  src: string;
};

export type FixedPhoto = {
  key: string;
  src: string;
  alt: string;
  width: number;
  height: number;
  focal: { x: number; y: number };
  // CSS object-position built from the focal point, e.g. "58% 20%".
  objectPosition: string;
  // Separate phone image (served on portrait screens), when one is set.
  mobile: { src: string; alt: string; width: number; height: number } | null;
};
```

- [ ] **Step 4: Create `lib/sitePhotos.ts`**

```ts
// Public-site reads of library photos placed in slots (lib/siteSlots.ts).
// Errors are thrown, not swallowed: pages use ISR (revalidate = 300), and
// a throw during background revalidation keeps the last good page instead
// of caching an empty grid.
import { publicImageUrl } from "@/lib/media";
import { focalToObjectPosition } from "@/lib/mediaLibrary";
import type { FixedSlotKey, GridSlotKey } from "@/lib/siteSlots";
import type { FixedPhoto, MasonryPhoto } from "@/lib/sitePhotoTypes";
import { getSupabaseClient } from "@/lib/supabase";

type AssetLite = { key: string; width: number; height: number; alt: string };
export type GridRow = { position: number; asset: AssetLite | null };
export type FixedRow = { focal_x: number; focal_y: number; asset: AssetLite | null; mobile: AssetLite | null };

const ASSET = "key, width, height, alt";

export function toMasonryPhotos(rows: GridRow[]): MasonryPhoto[] {
  return [...rows]
    .sort((x, y) => x.position - y.position)
    .flatMap((r) =>
      r.asset
        ? [{ key: r.asset.key, width: r.asset.width, height: r.asset.height, alt: r.asset.alt, src: publicImageUrl(r.asset.key) }]
        : [],
    );
}

export function toFixedPhoto(row: FixedRow & { asset: AssetLite }): FixedPhoto {
  const { asset, mobile } = row;
  return {
    key: asset.key,
    src: publicImageUrl(asset.key),
    alt: asset.alt,
    width: asset.width,
    height: asset.height,
    focal: { x: row.focal_x, y: row.focal_y },
    objectPosition: focalToObjectPosition(row.focal_x, row.focal_y),
    mobile: mobile
      ? { src: publicImageUrl(mobile.key), alt: mobile.alt, width: mobile.width, height: mobile.height }
      : null,
  };
}

export async function getGrid(slot: GridSlotKey): Promise<MasonryPhoto[]> {
  const { data, error } = await getSupabaseClient()
    .from("media_placements")
    .select(`position, asset:media_assets!media_placements_asset_id_fkey(${ASSET})`)
    .eq("slot", slot)
    .order("position", { ascending: true });
  if (error) throw error;
  return toMasonryPhotos((data ?? []) as unknown as GridRow[]);
}

export async function getFixed(slot: FixedSlotKey): Promise<FixedPhoto | null> {
  const { data, error } = await getSupabaseClient()
    .from("media_placements")
    .select(
      `focal_x, focal_y, asset:media_assets!media_placements_asset_id_fkey(${ASSET}), mobile:media_assets!media_placements_mobile_asset_id_fkey(${ASSET})`,
    )
    .eq("slot", slot)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  const row = data as unknown as FixedRow | null;
  if (!row?.asset) {
    console.error(`Site photo slot ${slot} is empty.`);
    return null;
  }
  return toFixedPhoto(row as FixedRow & { asset: AssetLite });
}
```

The test in Step 1 calls `toFixedPhoto` with a non-null asset. The signature takes `FixedRow & { asset: AssetLite }`, which is compatible with that.

- [ ] **Step 5: Point existing type imports at the new file**

In `lib/masonryPhotos.ts`, replace the `export type MasonryPhoto = { ... };` block with:

```ts
import type { MasonryPhoto } from "@/lib/sitePhotoTypes";
export type { MasonryPhoto };
```

In `components/MasonryGallery.tsx`, change `import type { MasonryPhoto } from "@/lib/masonryPhotos";` to `import type { MasonryPhoto } from "@/lib/sitePhotoTypes";`.

- [ ] **Step 6: Run tests and typecheck**

Run: `npm test && npx tsc --noEmit`. Expected: PASS. The whole suite must pass, including `galleryAlts`.

- [ ] **Step 7: Commit**

```bash
git add lib/sitePhotoTypes.ts lib/sitePhotos.ts lib/masonryPhotos.ts components/MasonryGallery.tsx tests/sitePhotos.test.ts
git commit -m "Add public site photo reads

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Import seed + migration + import endpoint

**Files:**
- Create: `lib/sitePhotosSeed.ts`, `lib/sitePhotosMigration.ts`, `app/api/admin/site-photos/import/route.ts`
- Test: `tests/sitePhotosMigration.test.ts`

**Interfaces:**
- Consumes: the four `*_MASONRY_PHOTOS` arrays from `lib/masonryPhotos.ts`; `GridSlotKey`, `FixedSlotKey`, `SITE_SLOTS`, `getSlot` (Task 1); `MediaCategory` (Task 1); `publicImageUrl`.
- Produces:
  - `SEED_GRIDS: SeedGrid[]`, `SEED_FIXED: SeedFixed[]`
  - `planImport(grids: SeedGrid[], fixed: SeedFixed[]): ImportPlan`
  - `runImport(supabase, plan: ImportPlan, measure: (key: string) => Promise<{ width: number; height: number }>): Promise<{ assetsAdded: number; gridsFilled: number; fixedFilled: number }>`
  - `measurePublicImage(key: string): Promise<{ width: number; height: number }>`
  - `unfilledSlots(supabase): Promise<string[]>`, the slot keys that have no placement
  - `POST /api/admin/site-photos/import` returns `{ assetsAdded, gridsFilled, fixedFilled }`

- [ ] **Step 1: Create `lib/sitePhotosSeed.ts`**

The alt strings below are copied verbatim from the current code. The boudoir card's alt is left empty because the same key is in the boudoir grid, and `planImport` takes the first non-empty alt.

```ts
// Today's hardcoded site photos, used once by the "Import current site
// photos" button (lib/sitePhotosMigration.ts). After import the database
// is the source of truth; this file only seeds empty slots.
import {
  BOUDOIR_MASONRY_PHOTOS, CREATIVE_PORTRAITS_MASONRY_PHOTOS, HEADSHOTS_MASONRY_PHOTOS, MUSIC_MASONRY_PHOTOS,
} from "@/lib/masonryPhotos";
import type { MediaCategory } from "@/lib/mediaLibrary";
import type { FixedSlotKey, GridSlotKey } from "@/lib/siteSlots";

export type SeedPhoto = { key: string; width: number; height: number; alt: string };
export type SeedGrid = { slot: GridSlotKey; category: MediaCategory; photos: SeedPhoto[] };
export type SeedFixed = {
  slot: FixedSlotKey;
  category: MediaCategory;
  key: string;
  alt: string;
  width?: number;
  height?: number;
  focalX: number;
  focalY: number;
  mobileKey?: string;
};

const strip = (photos: { key: string; width: number; height: number; alt: string }[]): SeedPhoto[] =>
  photos.map(({ key, width, height, alt }) => ({ key, width, height, alt }));

export const SEED_GRIDS: SeedGrid[] = [
  { slot: "grid:headshots", category: "headshots", photos: strip(HEADSHOTS_MASONRY_PHOTOS) },
  { slot: "grid:creative-portraits", category: "creative_portraits", photos: strip(CREATIVE_PORTRAITS_MASONRY_PHOTOS) },
  { slot: "grid:boudoir", category: "boudoir", photos: strip(BOUDOIR_MASONRY_PHOTOS) },
  { slot: "grid:music", category: "music", photos: strip(MUSIC_MASONRY_PHOTOS) },
];

export const SEED_FIXED: SeedFixed[] = [
  {
    slot: "hero:home", category: "general", key: "hero.jpg", mobileKey: "mobile/hero.jpg", focalX: 50, focalY: 50,
    alt: "Woman with dark wavy hair and a nose ring smiling and looking off to the side, framed through out-of-focus green leaves and branches in warm forest light.",
  },
  {
    slot: "hero:home-second", category: "general", key: "second.jpg", mobileKey: "mobile/second.jpg", focalX: 50, focalY: 15,
    alt: "Woman with long wavy dark hair tilted back, off-shoulder white blouse with puff sleeves, standing between two tree trunks with arms outstretched touching the bark, golden backlight filtering through leaves above.",
  },
  { slot: "card:home-boudoir", category: "boudoir", key: "boudoir/gallery/TRA_2587-Edit.jpg", alt: "", focalX: 58, focalY: 50 },
  {
    slot: "banner:headshots", category: "headshots", key: "headshots/lucas.jpg", mobileKey: "mobile/headshots/lucas.jpg",
    width: 6048, height: 4024, focalX: 50, focalY: 10,
    alt: "Black-and-white portrait of a man with dark tousled hair, faint forehead crease, and light stubble, dramatic side lighting on the left half of his face fading to black on the right, wearing a dark crewneck top against a pure black background.",
  },
  {
    slot: "banner:creative-portraits", category: "creative_portraits", key: "creative-portraits/KwaniHero.jpg",
    mobileKey: "mobile/creative-portraits/KwaniHero.jpg", width: 5708, height: 3211, focalX: 50, focalY: 50,
    alt: "Low-angle silhouette of a woman in a black slip dress, head tilted back and one fist raised above her hair, against a pale hazy sky in this Columbia, Missouri portrait.",
  },
  {
    slot: "banner:boudoir", category: "boudoir", key: "boudoir/AnonBanner.jpg", mobileKey: "mobile/boudoir/AnonBanner.jpg", focalX: 50, focalY: 50,
    alt: "Fine art boudoir portrait of a woman on hands and knees across a red studio floor in black lingerie and stockings, head bowed, in soft warm light.",
  },
  {
    slot: "banner:music", category: "music", key: "music/ZJ7_2203.jpg", mobileKey: "mobile/music/ZJ7_2203.jpg",
    width: 6048, height: 4024, focalX: 50, focalY: 50,
    alt: "Long-haired, bearded man in a fedora hat plays pedal steel guitar with a mallet, blue-lit from below against a dark red wall strung with colorful fairy lights.",
  },
  {
    slot: "about:portrait", category: "general", key: "zach-medium.jpg", width: 2009, height: 3016, focalX: 50, focalY: 50,
    alt: "Black-and-white portrait of Zach K. Johnson in profile, hands clasped in front of him, lit in dramatic low-key shadow against a dark background",
  },
];
```

- [ ] **Step 2: Write the failing test `tests/sitePhotosMigration.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import {
  BOUDOIR_MASONRY_PHOTOS, CREATIVE_PORTRAITS_MASONRY_PHOTOS, HEADSHOTS_MASONRY_PHOTOS, MUSIC_MASONRY_PHOTOS,
} from "@/lib/masonryPhotos";
import { SEED_FIXED, SEED_GRIDS } from "@/lib/sitePhotosSeed";
import { planImport } from "@/lib/sitePhotosMigration";
import { SITE_SLOTS } from "@/lib/siteSlots";

const current = {
  "grid:headshots": HEADSHOTS_MASONRY_PHOTOS,
  "grid:creative-portraits": CREATIVE_PORTRAITS_MASONRY_PHOTOS,
  "grid:boudoir": BOUDOIR_MASONRY_PHOTOS,
  "grid:music": MUSIC_MASONRY_PHOTOS,
} as const;

describe("planImport parity with today's site", () => {
  const plan = planImport(SEED_GRIDS, SEED_FIXED);
  const byKey = new Map(plan.assets.map((a) => [a.key, a]));

  it("every grid keeps its exact order and count", () => {
    for (const [slot, photos] of Object.entries(current)) {
      const grid = plan.grids.find((g) => g.slot === slot);
      expect(grid?.keys).toEqual(photos.map((p) => p.key));
    }
  });

  it("every grid photo keeps its alt, size and category", () => {
    for (const g of SEED_GRIDS) {
      for (const p of g.photos) {
        const a = byKey.get(p.key)!;
        expect(a.alt).toBe(p.alt);
        expect([a.width, a.height]).toEqual([p.width, p.height]);
      }
    }
    expect(byKey.get(HEADSHOTS_MASONRY_PHOTOS[0].key)?.category).toBe("headshots");
  });

  it("covers every slot exactly once", () => {
    const covered = [...plan.grids.map((g) => g.slot), ...plan.fixed.map((f) => f.slot)].sort();
    expect(covered).toEqual(SITE_SLOTS.map((s) => s.key).sort());
  });

  it("fixed spots keep their mobile crops and focal points", () => {
    expect(plan.fixed.filter((f) => f.mobileKey).length).toBe(6);
    expect(plan.fixed.find((f) => f.slot === "banner:headshots")).toMatchObject({ key: "headshots/lucas.jpg", mobileKey: "mobile/headshots/lucas.jpg", focalX: 50, focalY: 10 });
    expect(plan.fixed.find((f) => f.slot === "card:home-boudoir")).toMatchObject({ focalX: 58, focalY: 50, mobileKey: null });
    for (const f of plan.fixed) {
      expect(byKey.has(f.key)).toBe(true);
      if (f.mobileKey) expect(byKey.get(f.mobileKey)?.alt).toBe(byKey.get(f.key)?.alt);
    }
  });

  it("dedupes shared keys and takes the first non-empty alt (boudoir card = grid photo)", () => {
    const card = byKey.get("boudoir/gallery/TRA_2587-Edit.jpg")!;
    expect(card.alt.length).toBeGreaterThan(20);
    expect(plan.assets.filter((a) => a.key === card.key)).toHaveLength(1);
    expect(new Set(plan.assets.map((a) => a.key)).size).toBe(plan.assets.length);
  });

  it("every asset has alt text", () => {
    plan.assets.forEach((a) => expect(a.alt.trim().length).toBeGreaterThan(0));
  });
});
```

- [ ] **Step 3: Run and confirm failure**

Run: `npx vitest run tests/sitePhotosMigration.test.ts`. Expected: FAIL, module not found.

- [ ] **Step 4: Create `lib/sitePhotosMigration.ts`**

```ts
// One-time import of today's hardcoded site photos into the library
// (Admin → Site photos → "Import current site photos"). Idempotent: assets
// are matched by key, and only EMPTY slots are filled, so re-running never
// overwrites the owner's edits.
import sharp from "sharp";
import type { SupabaseClient } from "@supabase/supabase-js";
import { publicImageUrl } from "@/lib/media";
import type { MediaCategory } from "@/lib/mediaLibrary";
import { SITE_SLOTS } from "@/lib/siteSlots";
import type { SeedFixed, SeedGrid } from "@/lib/sitePhotosSeed";

export type PlannedAsset = { key: string; alt: string; category: MediaCategory; width: number | null; height: number | null };
export type ImportPlan = {
  assets: PlannedAsset[];
  grids: { slot: string; keys: string[] }[];
  fixed: { slot: string; key: string; focalX: number; focalY: number; mobileKey: string | null }[];
};

export function planImport(grids: SeedGrid[], fixed: SeedFixed[]): ImportPlan {
  const assets = new Map<string, PlannedAsset>();
  const note = (key: string, alt: string, category: MediaCategory, width?: number, height?: number) => {
    const existing = assets.get(key);
    if (!existing) {
      assets.set(key, { key, alt: alt.trim(), category, width: width ?? null, height: height ?? null });
      return;
    }
    if (!existing.alt && alt.trim()) existing.alt = alt.trim();
    if (existing.width === null && width && height) {
      existing.width = width;
      existing.height = height;
    }
  };
  for (const g of grids) for (const p of g.photos) note(p.key, p.alt, g.category, p.width, p.height);
  for (const f of fixed) {
    note(f.key, f.alt, f.category, f.width, f.height);
    if (f.mobileKey) note(f.mobileKey, "", f.category);
  }
  // Phone crops share their main image's alt.
  for (const f of fixed) {
    const mobile = f.mobileKey ? assets.get(f.mobileKey) : undefined;
    if (mobile && !mobile.alt) mobile.alt = assets.get(f.key)!.alt;
  }
  return {
    assets: [...assets.values()],
    grids: grids.map((g) => ({ slot: g.slot, keys: g.photos.map((p) => p.key) })),
    fixed: fixed.map((f) => ({ slot: f.slot, key: f.key, focalX: f.focalX, focalY: f.focalY, mobileKey: f.mobileKey ?? null })),
  };
}

export async function measurePublicImage(key: string): Promise<{ width: number; height: number }> {
  const res = await fetch(publicImageUrl(key));
  if (!res.ok) throw new Error(`Couldn't fetch ${key} (${res.status}).`);
  const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
  if (!meta.width || !meta.height) throw new Error(`Couldn't read the size of ${key}.`);
  // EXIF orientations 5–8 are rotated 90°, so the displayed size is swapped.
  const rotated = (meta.orientation ?? 1) >= 5;
  return rotated ? { width: meta.height, height: meta.width } : { width: meta.width, height: meta.height };
}

export async function unfilledSlots(supabase: SupabaseClient): Promise<string[]> {
  const { data, error } = await supabase.from("media_placements").select("slot");
  if (error) throw error;
  const filled = new Set((data ?? []).map((r) => r.slot as string));
  return SITE_SLOTS.map((s) => s.key).filter((k) => !filled.has(k));
}

export async function runImport(
  supabase: SupabaseClient,
  plan: ImportPlan,
  measure: (key: string) => Promise<{ width: number; height: number }>,
): Promise<{ assetsAdded: number; gridsFilled: number; fixedFilled: number }> {
  const keys = plan.assets.map((a) => a.key);
  const existing = await supabase.from("media_assets").select("id, key").in("key", keys);
  if (existing.error) throw existing.error;
  const have = new Set((existing.data ?? []).map((r) => r.key as string));

  const toInsert = [];
  for (const a of plan.assets.filter((x) => !have.has(x.key))) {
    const size = a.width && a.height ? { width: a.width, height: a.height } : await measure(a.key);
    toInsert.push({ key: a.key, alt: a.alt, category: a.category, width: size.width, height: size.height });
  }
  if (toInsert.length > 0) {
    const ins = await supabase.from("media_assets").upsert(toInsert, { onConflict: "key", ignoreDuplicates: true });
    if (ins.error) throw ins.error;
  }

  const all = await supabase.from("media_assets").select("id, key").in("key", keys);
  if (all.error) throw all.error;
  const idByKey = new Map((all.data ?? []).map((r) => [r.key as string, r.id as string]));
  const empty = new Set(await unfilledSlots(supabase));

  let gridsFilled = 0;
  for (const g of plan.grids) {
    if (!empty.has(g.slot)) continue;
    const ids = g.keys.map((k) => idByKey.get(k)!);
    const rpc = await supabase.rpc("set_grid_order", { p_slot: g.slot, p_asset_ids: ids });
    if (rpc.error) throw rpc.error;
    gridsFilled += 1;
  }

  let fixedFilled = 0;
  for (const f of plan.fixed) {
    if (!empty.has(f.slot)) continue;
    const ins = await supabase.from("media_placements").insert({
      slot: f.slot,
      asset_id: idByKey.get(f.key)!,
      position: 0,
      focal_x: f.focalX,
      focal_y: f.focalY,
      mobile_asset_id: f.mobileKey ? idByKey.get(f.mobileKey)! : null,
    });
    if (ins.error) throw ins.error;
    fixedFilled += 1;
  }

  return { assetsAdded: toInsert.length, gridsFilled, fixedFilled };
}
```

- [ ] **Step 5: Create `app/api/admin/site-photos/import/route.ts`**

```ts
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { serverError } from "@/lib/galleryAdmin";
import { SITE_SLOTS } from "@/lib/siteSlots";
import { SEED_FIXED, SEED_GRIDS } from "@/lib/sitePhotosSeed";
import { measurePublicImage, planImport, runImport } from "@/lib/sitePhotosMigration";

// Imports today's hardcoded site photos into the library and fills any
// empty slots. Safe to run more than once.
export async function POST() {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  try {
    const result = await runImport(getSupabaseClient(), planImport(SEED_GRIDS, SEED_FIXED), measurePublicImage);
    for (const path of new Set(SITE_SLOTS.flatMap((s) => s.paths))) revalidatePath(path);
    return Response.json(result);
  } catch (err) {
    return serverError("Site photo import failed", err);
  }
}
```

- [ ] **Step 6: Run tests and typecheck**

Run: `npm test && npx tsc --noEmit`. Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add lib/sitePhotosSeed.ts lib/sitePhotosMigration.ts app/api/admin/site-photos/import/route.ts tests/sitePhotosMigration.test.ts
git commit -m "Add one-time import of current site photos

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Library API routes

**Files:**
- Create: `app/api/admin/library/uploads/route.ts`, `app/api/admin/library/assets/route.ts`, `app/api/admin/library/assets/[id]/route.ts`, `app/api/admin/library/bulk/route.ts`

**Interfaces:**
- Consumes: `checkLibraryUpload`, `isMediaCategory` (Task 2); `newIncomingKey`, `createIncomingUploadUrl`, `isIncomingKey`, `readPrivateObject`, `deletePrivateObject` (Task 3); `createLibraryAsset`, `updateLibraryAsset`, `bulkEditAssets`, `deleteLibraryAsset` (Task 4); `isUuid` from `lib/relations.ts`; `serverError` from `lib/galleryAdmin.ts`.
- Produces the HTTP contract used by Task 8:
  - `POST /api/admin/library/uploads` with `{ filename, size }` returns `{ url, key, contentType }`
  - `POST /api/admin/library/assets` with `{ incomingKey, category }` returns `{ asset: MediaAsset }`
  - `PATCH /api/admin/library/assets/:id` with `{ alt?, category?, tags? }` returns `{ asset }`
  - `DELETE /api/admin/library/assets/:id` returns `{ ok: true }`, or **409** `{ error, usedIn: string[] }`, or 404
  - `POST /api/admin/library/bulk` with `{ ids, category?, addTags?, removeTags? }` returns `{ updated: number }`

- [ ] **Step 1: Create `app/api/admin/library/uploads/route.ts`**

```ts
import { requireAdmin } from "@/lib/adminAccess";
import { serverError } from "@/lib/galleryAdmin";
import { checkLibraryUpload } from "@/lib/mediaLibrary";
import { createIncomingUploadUrl, newIncomingKey } from "@/lib/mediaStorage";

// Body: { filename, size }. Returns a signed PUT URL into the private
// library-incoming/ holding area.
export async function POST(request: Request) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const filename = typeof b.filename === "string" ? b.filename : "";
  const size = typeof b.size === "number" ? b.size : Number.NaN;
  const check = checkLibraryUpload(filename, size);
  if (!check.ok) return Response.json({ error: check.reason }, { status: 400 });
  try {
    const key = newIncomingKey(filename);
    const url = await createIncomingUploadUrl(key, check.contentType);
    return Response.json({ url, key, contentType: check.contentType });
  } catch (err) {
    return serverError("Library upload target failed", err);
  }
}
```

- [ ] **Step 2: Create `app/api/admin/library/assets/route.ts`**

```ts
import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { serverError } from "@/lib/galleryAdmin";
import { createLibraryAsset } from "@/lib/mediaAssets";
import { isMediaCategory } from "@/lib/mediaLibrary";
import { deletePrivateObject, isIncomingKey, readPrivateObject } from "@/lib/mediaStorage";

// Body: { incomingKey, category }. Processes an uploaded original into the
// library, then deletes the original from the holding area.
export async function POST(request: Request) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const incomingKey = typeof b.incomingKey === "string" ? b.incomingKey : "";
  if (!isIncomingKey(incomingKey) || !isMediaCategory(b.category)) {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
  try {
    const original = await readPrivateObject(incomingKey);
    const asset = await createLibraryAsset(getSupabaseClient(), { original, category: b.category });
    await deletePrivateObject(incomingKey).catch((err) => console.error("Incoming cleanup failed:", incomingKey, err));
    return Response.json({ asset });
  } catch (err) {
    return serverError("Library processing failed", err);
  }
}
```

- [ ] **Step 3: Create `app/api/admin/library/assets/[id]/route.ts`**

```ts
import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { serverError } from "@/lib/galleryAdmin";
import { deleteLibraryAsset, updateLibraryAsset } from "@/lib/mediaAssets";
import { isMediaCategory, type MediaCategory } from "@/lib/mediaLibrary";
import { isUuid } from "@/lib/relations";

type Params = { params: Promise<{ id: string }> };

const MAX_ALT = 400;

// Body: any of { alt, category, tags }.
export async function PATCH(request: Request, { params }: Params) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { id } = await params;
  if (!isUuid(id)) return Response.json({ error: "Not found." }, { status: 404 });
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const patch: { alt?: string; category?: MediaCategory; tags?: string[] } = {};
  if (b.alt !== undefined) {
    if (typeof b.alt !== "string" || b.alt.length > MAX_ALT) return Response.json({ error: "Alt text is too long." }, { status: 400 });
    patch.alt = b.alt;
  }
  if (b.category !== undefined) {
    if (!isMediaCategory(b.category)) return Response.json({ error: "Unknown category." }, { status: 400 });
    patch.category = b.category;
  }
  if (b.tags !== undefined) {
    if (!Array.isArray(b.tags) || !b.tags.every((t) => typeof t === "string")) {
      return Response.json({ error: "Tags must be text." }, { status: 400 });
    }
    patch.tags = b.tags as string[];
  }
  try {
    const asset = await updateLibraryAsset(getSupabaseClient(), id, patch);
    if (!asset) return Response.json({ error: "Not found." }, { status: 404 });
    return Response.json({ asset });
  } catch (err) {
    return serverError("Library update failed", err);
  }
}

export async function DELETE(_request: Request, { params }: Params) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { id } = await params;
  if (!isUuid(id)) return Response.json({ error: "Not found." }, { status: 404 });
  try {
    const result = await deleteLibraryAsset(getSupabaseClient(), id);
    if (result.ok) return Response.json({ ok: true });
    if ("notFound" in result) return Response.json({ error: "Not found." }, { status: 404 });
    return Response.json(
      { error: `Still used on: ${result.usedIn.join(", ")}. Remove it there first.`, usedIn: result.usedIn },
      { status: 409 },
    );
  } catch (err) {
    return serverError("Library delete failed", err);
  }
}
```


- [ ] **Step 4: Create `app/api/admin/library/bulk/route.ts`**

```ts
import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { serverError } from "@/lib/galleryAdmin";
import { bulkEditAssets } from "@/lib/mediaAssets";
import { isMediaCategory, type MediaCategory } from "@/lib/mediaLibrary";
import { isUuid } from "@/lib/relations";

const strings = (v: unknown): string[] | null =>
  v === undefined ? [] : Array.isArray(v) && v.every((t) => typeof t === "string") ? (v as string[]) : null;

// Body: { ids, category?, addTags?, removeTags? }.
export async function POST(request: Request) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const ids = Array.isArray(b.ids) ? b.ids : [];
  const addTags = strings(b.addTags);
  const removeTags = strings(b.removeTags);
  const category = b.category === undefined ? undefined : b.category;
  if (
    ids.length === 0 || ids.length > 500 || !ids.every((id) => typeof id === "string" && isUuid(id)) ||
    !addTags || !removeTags || (category !== undefined && !isMediaCategory(category))
  ) {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }
  try {
    const updated = await bulkEditAssets(getSupabaseClient(), ids as string[], {
      category: category as MediaCategory | undefined,
      addTags,
      removeTags,
    });
    return Response.json({ updated });
  } catch (err) {
    return serverError("Library bulk edit failed", err);
  }
}
```

- [ ] **Step 5: Typecheck, lint, test**

Run: `npx tsc --noEmit && npm run lint && npm test`. Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add app/api/admin/library
git commit -m "Add media library admin API

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Library admin page + shared browser upload + nav

**Files:**
- Create: `lib/browserUpload.ts`, `app/admin/library/page.tsx`, `app/admin/library/LibraryManager.tsx`, `app/admin/library/AssetPanel.tsx`, `app/admin/library/LibraryUploader.tsx`
- Modify: `app/admin/galleries/[slug]/GalleryUploader.tsx` (import the moved helpers), `app/admin/AdminNav.tsx`

**Interfaces:**
- Consumes: the Task 7 HTTP contract; `listLibrary` (Task 4); `MediaAsset`, `CATEGORY_LABELS`, `MEDIA_CATEGORIES`, `hasAlt`, `normalizeTags`, `checkLibraryUpload` (Tasks 1–2); `publicImageUrl`.
- Produces:
  - `putWithProgress(url, body, contentType, onProgress): Promise<string>` and `adminApi<T>(url, body?, method?): Promise<T>` from `lib/browserUpload.ts`
  - `/admin/library` page
  - `AssetPanel` is used again by the site photos page (Task 10) for inline alt editing

- [ ] **Step 1: Create `lib/browserUpload.ts`** by moving the two helpers out of `GalleryUploader.tsx` unchanged, plus a method option:

```ts
// Browser-side helpers shared by the admin uploaders (galleries, library).

// PUT a blob to a signed URL with progress. Resolves with the ETag header
// (needed to finish a multipart upload; R2's CORS rule must expose it).
export function putWithProgress(
  url: string,
  body: Blob,
  contentType: string | null,
  onProgress: (loaded: number) => void,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    if (contentType) xhr.setRequestHeader("Content-Type", contentType);
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.getResponseHeader("ETag") ?? "");
      else reject(new Error(`Storage refused the upload (${xhr.status}).`));
    };
    xhr.onerror = () =>
      reject(new Error("Upload blocked — check your connection (or the R2 CORS rule)."));
    xhr.send(body);
  });
}

// JSON call to an admin API route; throws with the route's error message.
export async function adminApi<T>(url: string, body?: unknown, method?: string): Promise<T> {
  const res = await fetch(url, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? "Something went wrong.");
  return data;
}
```

In `GalleryUploader.tsx`:
- delete the local `putWithProgress` and `api` functions;
- add `import { adminApi as api, putWithProgress } from "@/lib/browserUpload";`.

Nothing else changes.

- [ ] **Step 2: Create `app/admin/library/page.tsx`**

```tsx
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
```

- [ ] **Step 3: Create `app/admin/library/LibraryUploader.tsx`**

```tsx
"use client";

import { useRef, useState } from "react";
import { adminApi, putWithProgress } from "@/lib/browserUpload";
import { CATEGORY_LABELS, MEDIA_CATEGORIES, checkLibraryUpload, type MediaAsset, type MediaCategory } from "@/lib/mediaLibrary";

type Row = { id: number; name: string; status: "waiting" | "uploading" | "processing" | "done" | "failed"; note: string };

const CONCURRENCY = 2;

export default function LibraryUploader({ onAdded }: { onAdded: (asset: MediaAsset) => void }) {
  const [category, setCategory] = useState<MediaCategory>("general");
  const [rows, setRows] = useState<Row[]>([]);
  const [running, setRunning] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const nextId = useRef(1);

  const patch = (id: number, update: Partial<Row>) =>
    setRows((list) => list.map((r) => (r.id === id ? { ...r, ...update } : r)));

  async function uploadOne(id: number, file: File) {
    try {
      patch(id, { status: "uploading", note: "" });
      const { url, key, contentType } = await adminApi<{ url: string; key: string; contentType: string }>(
        "/api/admin/library/uploads",
        { filename: file.name, size: file.size },
      );
      await putWithProgress(url, file, contentType, (loaded) =>
        patch(id, { note: `${Math.floor((loaded / file.size) * 100)}%` }),
      );
      patch(id, { status: "processing", note: "" });
      const { asset } = await adminApi<{ asset: MediaAsset }>("/api/admin/library/assets", { incomingKey: key, category });
      patch(id, { status: "done", note: "Added — add alt text before placing" });
      onAdded(asset);
    } catch (err) {
      patch(id, { status: "failed", note: err instanceof Error ? err.message : "Upload failed." });
    }
  }

  async function addFiles(list: FileList) {
    const files = Array.from(list);
    const queue: { id: number; file: File }[] = [];
    const fresh: Row[] = files.map((file) => {
      const id = nextId.current++;
      const check = checkLibraryUpload(file.name, file.size);
      if (!check.ok) return { id, name: file.name, status: "failed", note: check.reason };
      queue.push({ id, file });
      return { id, name: file.name, status: "waiting", note: "" };
    });
    setRows((r) => [...r, ...fresh]);
    if (queue.length === 0) return;
    setRunning(true);
    const worker = async () => {
      while (queue.length > 0) {
        const next = queue.shift()!;
        await uploadOne(next.id, next.file);
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    setRunning(false);
  }

  return (
    <section className="border border-border p-5">
      <p className="text-xs uppercase tracking-[0.2em] text-muted">Upload to library</p>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <label className="text-sm text-foreground">
          Category{" "}
          <select
            value={category}
            disabled={running}
            onChange={(e) => setCategory(e.target.value as MediaCategory)}
            className="ml-2 border border-border bg-background px-2 py-1"
          >
            {MEDIA_CATEGORIES.map((c) => (
              <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={running}
          onClick={() => inputRef.current?.click()}
          className="border border-foreground px-5 py-2 text-xs uppercase tracking-[0.2em] text-foreground hover:bg-foreground hover:text-background disabled:opacity-50"
        >
          {running ? "Uploading…" : "Choose photos"}
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,image/avif"
          className="hidden"
          onChange={(e) => {
            if (e.target.files) addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <span className="text-xs text-muted">JPG, PNG, WebP or AVIF up to 96 MB. Location data is removed.</span>
      </div>
      {rows.length > 0 && (
        <ul className="mt-4 divide-y divide-border border-y border-border text-sm">
          {rows.map((r) => (
            <li key={r.id} className="flex justify-between gap-3 py-2">
              <span className="truncate">{r.name}</span>
              <span className={`shrink-0 text-xs ${r.status === "failed" ? "text-red-700" : r.status === "done" ? "text-accent" : "text-muted"}`}>
                {r.status === "processing" ? "Processing…" : r.note || r.status}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
```

- [ ] **Step 4: Create `app/admin/library/AssetPanel.tsx`**

```tsx
"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { adminApi } from "@/lib/browserUpload";
import { publicImageUrl } from "@/lib/media";
import { CATEGORY_LABELS, MEDIA_CATEGORIES, normalizeTags, type MediaAsset, type MediaCategory } from "@/lib/mediaLibrary";

// Side panel for one library photo: alt, category, tags, source, usage,
// delete. Also used inline by the site photos picker to fill missing alt.
export default function AssetPanel({
  asset,
  usedIn,
  onSaved,
  onDeleted,
  onClose,
}: {
  asset: MediaAsset;
  usedIn: string[];
  onSaved: (asset: MediaAsset) => void;
  onDeleted?: (id: string) => void;
  onClose: () => void;
}) {
  const [alt, setAlt] = useState(asset.alt);
  const [category, setCategory] = useState<MediaCategory>(asset.category);
  const [tags, setTags] = useState(asset.tags.join(", "));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function save() {
    setBusy(true);
    setMessage("");
    try {
      const { asset: saved } = await adminApi<{ asset: MediaAsset }>(
        `/api/admin/library/assets/${asset.id}`,
        { alt, category, tags: normalizeTags(tags.split(",")) },
        "PATCH",
      );
      onSaved(saved);
      setMessage("Saved.");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Couldn’t save.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setMessage("");
    try {
      await adminApi(`/api/admin/library/assets/${asset.id}`, undefined, "DELETE");
      onDeleted?.(asset.id);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Couldn’t delete.");
      setConfirmDelete(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="fixed inset-y-0 right-0 z-30 w-full max-w-md overflow-y-auto border-l border-border bg-background p-6 shadow-xl">
      <div className="mb-4 flex justify-between">
        <p className="text-xs uppercase tracking-[0.2em] text-muted">Photo</p>
        <button type="button" onClick={onClose} className="text-xs uppercase tracking-[0.15em] text-muted underline">
          Close
        </button>
      </div>
      <div className="relative mb-4 w-full" style={{ aspectRatio: `${asset.width} / ${asset.height}` }}>
        <Image src={publicImageUrl(asset.key)} alt="" fill sizes="448px" className="object-contain" />
      </div>
      <p className="mb-4 text-xs text-muted">{asset.width}×{asset.height}</p>

      <label className="block text-sm text-foreground">
        Alt text <span className="text-muted">(required to place on the site)</span>
        <textarea value={alt} onChange={(e) => setAlt(e.target.value)} rows={3} maxLength={400}
          className="mt-1 w-full border border-border bg-background p-2 text-sm" />
      </label>
      <label className="mt-3 block text-sm text-foreground">
        Category
        <select value={category} onChange={(e) => setCategory(e.target.value as MediaCategory)}
          className="mt-1 w-full border border-border bg-background p-2 text-sm">
          {MEDIA_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
        </select>
      </label>
      <label className="mt-3 block text-sm text-foreground">
        Tags <span className="text-muted">(comma-separated)</span>
        <input value={tags} onChange={(e) => setTags(e.target.value)}
          className="mt-1 w-full border border-border bg-background p-2 text-sm" />
      </label>
      <button type="button" disabled={busy} onClick={save}
        className="mt-4 border border-foreground px-5 py-2 text-xs uppercase tracking-[0.2em] hover:bg-foreground hover:text-background disabled:opacity-50">
        Save
      </button>

      <dl className="mt-6 space-y-2 text-sm">
        <div>
          <dt className="text-xs uppercase tracking-[0.15em] text-muted">From</dt>
          <dd>
            {asset.source_client_name ? (
              <>
                {asset.source_client_name} · {asset.source_filename}
                {asset.source_booking_id && (
                  <> · <Link className="underline" href={`/admin/bookings/${asset.source_booking_id}`}>booking</Link></>
                )}
              </>
            ) : (
              "Direct upload / original site photo"
            )}
          </dd>
        </div>
        {asset.release_override_at && (
          <div>
            <dt className="text-xs uppercase tracking-[0.15em] text-red-700">Release override</dt>
            <dd>
              No signed release; confirmed by typing “{asset.release_override_name}” on{" "}
              {new Date(asset.release_override_at).toLocaleDateString("en-US")}.
            </dd>
          </div>
        )}
        <div>
          <dt className="text-xs uppercase tracking-[0.15em] text-muted">Used on</dt>
          <dd>{usedIn.length > 0 ? usedIn.join(", ") : "Not placed anywhere"}</dd>
        </div>
      </dl>

      {onDeleted && (
        <div className="mt-6 border-t border-border pt-4">
          {usedIn.length > 0 ? (
            <p className="text-xs text-muted">Remove it from {usedIn.join(", ")} before deleting.</p>
          ) : confirmDelete ? (
            <div className="flex items-center gap-4 text-xs">
              <span>Delete from the library?</span>
              <button type="button" disabled={busy} onClick={remove} className="uppercase tracking-[0.15em] text-red-700 underline">Delete</button>
              <button type="button" onClick={() => setConfirmDelete(false)} className="uppercase tracking-[0.15em] text-muted underline">Keep</button>
            </div>
          ) : (
            <button type="button" onClick={() => setConfirmDelete(true)}
              className="text-xs uppercase tracking-[0.15em] text-red-700 underline">Delete from library</button>
          )}
        </div>
      )}
      {message && <p className="mt-4 text-sm text-muted">{message}</p>}
    </aside>
  );
}
```

Check the booking link path. If admin booking detail pages aren't at `/admin/bookings/[id]`, run `ls app/admin/bookings` and link to whatever path exists. If there's no detail page, show plain text instead of a link.

- [ ] **Step 5: Create `app/admin/library/LibraryManager.tsx`**

```tsx
"use client";

import Image from "next/image";
import { useMemo, useState } from "react";
import { adminApi } from "@/lib/browserUpload";
import { publicImageUrl } from "@/lib/media";
import {
  CATEGORY_LABELS, MEDIA_CATEGORIES, hasAlt, normalizeTags,
  type MediaAsset, type MediaCategory,
} from "@/lib/mediaLibrary";
import AssetPanel from "./AssetPanel";
import LibraryUploader from "./LibraryUploader";

type Filters = { category: MediaCategory | ""; tag: string; source: "" | "gallery" | "direct"; unplaced: boolean; missingAlt: boolean; q: string };

export default function LibraryManager({ initialAssets, usage }: { initialAssets: MediaAsset[]; usage: Record<string, string[]> }) {
  const [assets, setAssets] = useState(initialAssets);
  const [filters, setFilters] = useState<Filters>({ category: "", tag: "", source: "", unplaced: false, missingAlt: false, q: "" });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const [bulkCategory, setBulkCategory] = useState<MediaCategory | "">("");
  const [bulkTags, setBulkTags] = useState("");
  const [message, setMessage] = useState("");

  const allTags = useMemo(() => [...new Set(assets.flatMap((a) => a.tags))].sort(), [assets]);
  const shown = assets.filter((a) =>
    (!filters.category || a.category === filters.category) &&
    (!filters.tag || a.tags.includes(filters.tag)) &&
    (!filters.source || (filters.source === "gallery") === (a.source_gallery_id !== null || a.source_client_name !== null)) &&
    (!filters.unplaced || !(usage[a.id]?.length)) &&
    (!filters.missingAlt || !hasAlt(a)) &&
    (!filters.q || a.alt.toLowerCase().includes(filters.q.toLowerCase())),
  );
  const open = assets.find((a) => a.id === openId) ?? null;
  const replace = (next: MediaAsset) => setAssets((list) => list.map((a) => (a.id === next.id ? next : a)));

  function toggle(id: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function applyBulk(removeTags: boolean) {
    setMessage("");
    const tags = normalizeTags(bulkTags.split(","));
    try {
      await adminApi("/api/admin/library/bulk", {
        ids: [...selected],
        ...(bulkCategory ? { category: bulkCategory } : {}),
        ...(removeTags ? { removeTags: tags } : { addTags: tags }),
      });
      setAssets((list) =>
        list.map((a) => {
          if (!selected.has(a.id)) return a;
          const nextTags = removeTags ? a.tags.filter((t) => !tags.includes(t)) : normalizeTags([...a.tags, ...tags]);
          return { ...a, category: bulkCategory || a.category, tags: nextTags };
        }),
      );
      setMessage(`Updated ${selected.size}.`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Couldn’t update.");
    }
  }

  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setFilters((f) => ({ ...f, [k]: v }));

  return (
    <div className="space-y-8">
      <LibraryUploader onAdded={(a) => setAssets((list) => [a, ...list])} />

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <select value={filters.category} onChange={(e) => set("category", e.target.value as MediaCategory | "")} className="border border-border bg-background px-2 py-1">
          <option value="">All categories</option>
          {MEDIA_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
        </select>
        <select value={filters.tag} onChange={(e) => set("tag", e.target.value)} className="border border-border bg-background px-2 py-1">
          <option value="">Any tag</option>
          {allTags.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <select value={filters.source} onChange={(e) => set("source", e.target.value as Filters["source"])} className="border border-border bg-background px-2 py-1">
          <option value="">Any source</option>
          <option value="gallery">From a client gallery</option>
          <option value="direct">Direct / original</option>
        </select>
        <label className="flex items-center gap-1"><input type="checkbox" checked={filters.unplaced} onChange={(e) => set("unplaced", e.target.checked)} /> Not placed</label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={filters.missingAlt} onChange={(e) => set("missingAlt", e.target.checked)} /> Missing alt</label>
        <input placeholder="Search alt text" value={filters.q} onChange={(e) => set("q", e.target.value)} className="border border-border bg-background px-2 py-1" />
        <span className="text-muted">{shown.length} of {assets.length}</span>
      </div>

      <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
        {shown.map((a) => (
          <li key={a.id} className="relative">
            <button type="button" onClick={() => setOpenId(a.id)} className="relative block aspect-square w-full overflow-hidden bg-foreground/5">
              <Image src={publicImageUrl(a.key)} alt={a.alt} fill sizes="200px" className="object-cover" />
              {!hasAlt(a) && <span className="absolute bottom-1 left-1 bg-red-700 px-1 text-[10px] text-white">No alt</span>}
              {usage[a.id]?.length ? <span className="absolute bottom-1 right-1 bg-background/90 px-1 text-[10px]">On site</span> : null}
            </button>
            <input
              type="checkbox"
              aria-label="Select"
              checked={selected.has(a.id)}
              onChange={() => toggle(a.id)}
              className="absolute left-1 top-1 h-4 w-4"
            />
          </li>
        ))}
      </ul>

      {selected.size > 0 && (
        <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-3 border border-foreground bg-background p-4 text-sm shadow-lg">
          <span>{selected.size} selected</span>
          <select value={bulkCategory} onChange={(e) => setBulkCategory(e.target.value as MediaCategory | "")} className="border border-border bg-background px-2 py-1">
            <option value="">Keep category</option>
            {MEDIA_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
          </select>
          <input placeholder="tags, comma-separated" value={bulkTags} onChange={(e) => setBulkTags(e.target.value)} className="border border-border bg-background px-2 py-1" />
          <button type="button" onClick={() => applyBulk(false)} className="text-xs uppercase tracking-[0.15em] underline">Apply / add tags</button>
          <button type="button" onClick={() => applyBulk(true)} className="text-xs uppercase tracking-[0.15em] underline">Remove tags</button>
          <button type="button" onClick={() => setSelected(new Set())} className="text-xs uppercase tracking-[0.15em] text-muted underline">Clear</button>
        </div>
      )}
      {message && <p className="text-sm text-muted">{message}</p>}

      {open && (
        <AssetPanel
          key={open.id}
          asset={open}
          usedIn={usage[open.id] ?? []}
          onSaved={replace}
          onDeleted={(id) => {
            setAssets((list) => list.filter((a) => a.id !== id));
            setOpenId(null);
          }}
          onClose={() => setOpenId(null)}
        />
      )}
    </div>
  );
}
```

- [ ] **Step 6: Update `app/admin/AdminNav.tsx`**

Replace `{ label: "Galleries", href: "/admin/galleries", links: [] },` with:

```ts
  {
    label: "Galleries",
    href: "/admin/galleries",
    links: [
      { href: "/admin/galleries", label: "Client galleries" },
      { href: "/admin/library", label: "Library" },
      { href: "/admin/site-photos", label: "Site photos" },
    ],
  },
```

Add these entries to `SECTION_LABELS`: `library: "Library",` and `"site-photos": "Site photos",`.

- [ ] **Step 7: Typecheck, lint and test, then check it in the browser**

Run: `npx tsc --noEmit && npm run lint && npm test`. Expected: PASS. `adminPageAuth.test.ts` now covers `app/admin/library/page.tsx`.

Next, run `npm run dev`, open `/admin/library` and confirm it renders an empty library. **Don't upload anything.** Uploads write to the real buckets; the owner tests them live after deploy.

- [ ] **Step 8: Commit**

```bash
git add lib/browserUpload.ts app/admin/library app/admin/galleries/[slug]/GalleryUploader.tsx app/admin/AdminNav.tsx
git commit -m "Add Admin → Library page

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Site photos API (grid + fixed)

**Files:**
- Create: `app/api/admin/site-photos/grid/route.ts`, `app/api/admin/site-photos/fixed/route.ts`, `lib/sitePhotoSaves.ts`
- Test: `tests/sitePhotoSaves.test.ts`

**Interfaces:**
- Consumes: `isGridSlot`, `isFixedSlot`, `getSlot` (Task 1); `hasAlt`, `clampFocal` (Task 2); `isUuid`.
- Produces:
  - `validateGridSave(body: unknown): { ok: true; slot: GridSlotKey; assetIds: string[] } | { ok: false; error: string }` (pure)
  - `validateFixedSave(body: unknown): { ok: true; slot: FixedSlotKey; assetId: string; focalX: number; focalY: number; mobileAssetId: string | null } | { ok: false; error: string }` (pure)
  - `PUT /api/admin/site-photos/grid` with `{ slot, assetIds }` returns `{ ok: true }`. It returns 400 if any asset is missing or has no alt.
  - `PUT /api/admin/site-photos/fixed` with `{ slot, assetId, focalX, focalY, mobileAssetId }` returns `{ ok: true }`, with the same alt rule (the phone image needs alt too).

- [ ] **Step 1: Write the failing test `tests/sitePhotoSaves.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { validateFixedSave, validateGridSave } from "@/lib/sitePhotoSaves";

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";

describe("validateGridSave", () => {
  it("accepts a grid slot and unique uuids", () => {
    expect(validateGridSave({ slot: "grid:music", assetIds: [U1, U2] })).toEqual({ ok: true, slot: "grid:music", assetIds: [U1, U2] });
  });
  it("accepts an empty grid", () => {
    expect(validateGridSave({ slot: "grid:music", assetIds: [] }).ok).toBe(true);
  });
  it("rejects fixed slots, duplicates, bad ids", () => {
    expect(validateGridSave({ slot: "hero:home", assetIds: [U1] }).ok).toBe(false);
    expect(validateGridSave({ slot: "grid:music", assetIds: [U1, U1] }).ok).toBe(false);
    expect(validateGridSave({ slot: "grid:music", assetIds: ["x"] }).ok).toBe(false);
    expect(validateGridSave(null).ok).toBe(false);
  });
});

describe("validateFixedSave", () => {
  it("accepts and clamps focal", () => {
    expect(validateFixedSave({ slot: "hero:home", assetId: U1, focalX: 140, focalY: 12.4, mobileAssetId: null })).toEqual({
      ok: true, slot: "hero:home", assetId: U1, focalX: 100, focalY: 12, mobileAssetId: null,
    });
  });
  it("rejects grid slots, a missing asset, and a bad mobile id", () => {
    expect(validateFixedSave({ slot: "grid:music", assetId: U1 }).ok).toBe(false);
    expect(validateFixedSave({ slot: "hero:home" }).ok).toBe(false);
    expect(validateFixedSave({ slot: "hero:home", assetId: U1, mobileAssetId: "x" }).ok).toBe(false);
  });
});
```

- [ ] **Step 2: Run and confirm failure**

Run: `npx vitest run tests/sitePhotoSaves.test.ts`. Expected: FAIL.

- [ ] **Step 3: Create `lib/sitePhotoSaves.ts`**

```ts
// Request validation for the site photos editor saves (pure).
import { clampFocal } from "@/lib/mediaLibrary";
import { isUuid } from "@/lib/relations";
import { isFixedSlot, isGridSlot, type FixedSlotKey, type GridSlotKey } from "@/lib/siteSlots";

const MAX_GRID = 500;

export function validateGridSave(
  body: unknown,
): { ok: true; slot: GridSlotKey; assetIds: string[] } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.slot !== "string" || !isGridSlot(b.slot)) return { ok: false, error: "Unknown grid." };
  const ids = b.assetIds;
  if (!Array.isArray(ids) || ids.length > MAX_GRID || !ids.every((id) => typeof id === "string" && isUuid(id))) {
    return { ok: false, error: "Invalid photo list." };
  }
  if (new Set(ids).size !== ids.length) return { ok: false, error: "A photo is listed twice." };
  return { ok: true, slot: b.slot, assetIds: ids as string[] };
}

export function validateFixedSave(
  body: unknown,
):
  | { ok: true; slot: FixedSlotKey; assetId: string; focalX: number; focalY: number; mobileAssetId: string | null }
  | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (typeof b.slot !== "string" || !isFixedSlot(b.slot)) return { ok: false, error: "Unknown spot." };
  if (typeof b.assetId !== "string" || !isUuid(b.assetId)) return { ok: false, error: "Choose a photo." };
  const mobile = b.mobileAssetId ?? null;
  if (mobile !== null && (typeof mobile !== "string" || !isUuid(mobile))) return { ok: false, error: "Invalid phone image." };
  return {
    ok: true,
    slot: b.slot,
    assetId: b.assetId,
    focalX: clampFocal(b.focalX),
    focalY: clampFocal(b.focalY),
    mobileAssetId: mobile as string | null,
  };
}
```

- [ ] **Step 4: Create `app/api/admin/site-photos/grid/route.ts`**

```ts
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { serverError } from "@/lib/galleryAdmin";
import { getSlot } from "@/lib/siteSlots";
import { validateGridSave } from "@/lib/sitePhotoSaves";

// Body: { slot, assetIds } — the grid's complete new order.
export async function PUT(request: Request) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const v = validateGridSave(await request.json().catch(() => null));
  if (!v.ok) return Response.json({ error: v.error }, { status: 400 });
  const supabase = getSupabaseClient();
  try {
    if (v.assetIds.length > 0) {
      const { data, error } = await supabase.from("media_assets").select("id, alt").in("id", v.assetIds);
      if (error) throw error;
      if ((data ?? []).length !== v.assetIds.length) {
        return Response.json({ error: "A photo is no longer in the library." }, { status: 400 });
      }
      if ((data ?? []).some((a) => !(a.alt as string).trim())) {
        return Response.json({ error: "Every photo needs alt text before it goes on the site." }, { status: 400 });
      }
    }
    const rpc = await supabase.rpc("set_grid_order", { p_slot: v.slot, p_asset_ids: v.assetIds });
    if (rpc.error) throw rpc.error;
    for (const path of getSlot(v.slot)!.paths) revalidatePath(path);
    return Response.json({ ok: true });
  } catch (err) {
    return serverError("Grid save failed", err);
  }
}
```

- [ ] **Step 5: Create `app/api/admin/site-photos/fixed/route.ts`**

```ts
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { serverError } from "@/lib/galleryAdmin";
import { getSlot } from "@/lib/siteSlots";
import { validateFixedSave } from "@/lib/sitePhotoSaves";

// Body: { slot, assetId, focalX, focalY, mobileAssetId|null }. Fixed spots
// are only ever replaced, never emptied.
export async function PUT(request: Request) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const v = validateFixedSave(await request.json().catch(() => null));
  if (!v.ok) return Response.json({ error: v.error }, { status: 400 });
  const supabase = getSupabaseClient();
  try {
    const ids = [v.assetId, ...(v.mobileAssetId ? [v.mobileAssetId] : [])];
    const { data, error } = await supabase.from("media_assets").select("id, alt").in("id", ids);
    if (error) throw error;
    if ((data ?? []).length !== new Set(ids).size) {
      return Response.json({ error: "A photo is no longer in the library." }, { status: 400 });
    }
    if ((data ?? []).some((a) => !(a.alt as string).trim())) {
      return Response.json({ error: "Every photo needs alt text before it goes on the site." }, { status: 400 });
    }
    const row = {
      asset_id: v.assetId,
      focal_x: v.focalX,
      focal_y: v.focalY,
      mobile_asset_id: v.mobileAssetId,
      updated_at: new Date().toISOString(),
    };
    const existing = await supabase.from("media_placements").select("id").eq("slot", v.slot);
    if (existing.error) throw existing.error;
    const [first, ...extra] = existing.data ?? [];
    if (first) {
      const upd = await supabase.from("media_placements").update(row).eq("id", first.id);
      if (upd.error) throw upd.error;
      // A race could have left a second row; the newest is what pages read,
      // so drop any extras to keep exactly one.
      if (extra.length > 0) {
        await supabase.from("media_placements").delete().in("id", extra.map((r) => r.id));
      }
    } else {
      const ins = await supabase.from("media_placements").insert({ slot: v.slot, position: 0, ...row });
      if (ins.error) throw ins.error;
    }
    for (const path of getSlot(v.slot)!.paths) revalidatePath(path);
    return Response.json({ ok: true });
  } catch (err) {
    return serverError("Fixed spot save failed", err);
  }
}
```

- [ ] **Step 6: Run tests, typecheck and lint**

Run: `npm test && npx tsc --noEmit && npm run lint`. Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add lib/sitePhotoSaves.ts tests/sitePhotoSaves.test.ts app/api/admin/site-photos
git commit -m "Add site photos save API

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Site photos editor: grids, picker, import button

**Files:**
- Create: `app/admin/site-photos/page.tsx`, `SitePhotosEditor.tsx`, `GridSlotEditor.tsx`, `AssetPicker.tsx`

**Interfaces:**
- Consumes: `listLibrary` (Task 4); `unfilledSlots` (Task 6); `slotsByPage`, `SlotDef` (Task 1); `shuffled`, `moveItem`, `addToTop`, `hasAlt`, `CATEGORY_LABELS`, `MEDIA_CATEGORIES` (Tasks 1–2); `AssetPanel` (Task 8); `adminApi` (Task 8); the grid and import endpoints (Tasks 6 and 9).
- Produces:
  - `AssetPicker` props: `{ assets: MediaAsset[]; category: MediaCategory; exclude: Set<string>; multiple: boolean; onPick(ids: string[]): void; onClose(): void; onAssetSaved(a: MediaAsset): void }`
  - `type SlotState = { slot: string; assetIds: string[]; focalX: number; focalY: number; mobileAssetId: string | null }`, which `FixedSlotEditor` (Task 14) also uses

- [ ] **Step 1: Create `app/admin/site-photos/page.tsx`**

```tsx
import type { Metadata } from "next";
import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { listLibrary } from "@/lib/mediaAssets";
import { unfilledSlots } from "@/lib/sitePhotosMigration";
import SitePhotosEditor, { type SlotState } from "./SitePhotosEditor";

export function generateMetadata(): Metadata {
  return { title: "Admin — Site photos" };
}

export default async function AdminSitePhotosPage() {
  if (!(await requireAdmin())) return null;
  const supabase = getSupabaseClient();
  try {
    const [{ assets, usage }, placements, empty] = await Promise.all([
      listLibrary(supabase),
      supabase.from("media_placements").select("slot, asset_id, position, focal_x, focal_y, mobile_asset_id, updated_at").order("position"),
      unfilledSlots(supabase),
    ]);
    if (placements.error) throw placements.error;
    const slots: Record<string, SlotState> = {};
    for (const p of placements.data ?? []) {
      const s = (slots[p.slot] ??= { slot: p.slot, assetIds: [], focalX: p.focal_x, focalY: p.focal_y, mobileAssetId: p.mobile_asset_id });
      s.assetIds.push(p.asset_id);
    }
    return (
      <div className="mx-auto w-full max-w-6xl px-6 py-16 sm:px-10">
        <h1 className="mb-2 font-serif text-3xl italic text-foreground sm:text-4xl">Site photos</h1>
        <p className="mb-10 text-sm text-muted">Choose which library photos appear where. Changes go live within seconds.</p>
        <SitePhotosEditor assets={assets} usage={usage} initialSlots={slots} emptySlots={empty} />
      </div>
    );
  } catch (err) {
    console.error("Site photos load failed:", err);
    return (
      <div className="mx-auto w-full max-w-6xl px-6 py-16 sm:px-10">
        <p className="text-muted">Site photos couldn&rsquo;t be loaded right now.</p>
      </div>
    );
  }
}
```

- [ ] **Step 2: Create `app/admin/site-photos/AssetPicker.tsx`**

```tsx
"use client";

import Image from "next/image";
import { useState } from "react";
import { publicImageUrl } from "@/lib/media";
import { CATEGORY_LABELS, hasAlt, type MediaAsset, type MediaCategory } from "@/lib/mediaLibrary";
import AssetPanel from "../library/AssetPanel";

// Modal picker over the library. Opens filtered to the spot's category;
// photos without alt text open the alt editor instead of being picked.
export default function AssetPicker({
  assets, category, exclude, multiple, onPick, onClose, onAssetSaved,
}: {
  assets: MediaAsset[];
  category: MediaCategory;
  exclude: Set<string>;
  multiple: boolean;
  onPick: (ids: string[]) => void;
  onClose: () => void;
  onAssetSaved: (a: MediaAsset) => void;
}) {
  const [allCategories, setAllCategories] = useState(false);
  const [q, setQ] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [needsAlt, setNeedsAlt] = useState<MediaAsset | null>(null);

  const shown = assets.filter(
    (a) =>
      !exclude.has(a.id) &&
      (allCategories || a.category === category) &&
      (!q || a.alt.toLowerCase().includes(q.toLowerCase()) || a.tags.some((t) => t.includes(q.toLowerCase()))),
  );

  function choose(a: MediaAsset) {
    if (!hasAlt(a)) {
      setNeedsAlt(a);
      return;
    }
    if (!multiple) {
      onPick([a.id]);
      return;
    }
    setChosen((c) => (c.includes(a.id) ? c.filter((id) => id !== a.id) : [...c, a.id]));
  }

  return (
    <div className="fixed inset-0 z-20 flex items-start justify-center overflow-y-auto bg-black/50 p-6" role="dialog" aria-modal="true">
      <div className="w-full max-w-5xl bg-background p-6">
        <div className="mb-4 flex flex-wrap items-center gap-4 text-sm">
          <p className="text-xs uppercase tracking-[0.2em] text-muted">
            {allCategories ? "All photos" : CATEGORY_LABELS[category]}
          </p>
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={allCategories} onChange={(e) => setAllCategories(e.target.checked)} /> All photos
          </label>
          <input placeholder="Search alt or tag" value={q} onChange={(e) => setQ(e.target.value)} className="border border-border bg-background px-2 py-1" />
          <span className="ml-auto flex gap-4">
            {multiple && (
              <button type="button" disabled={chosen.length === 0} onClick={() => onPick(chosen)}
                className="border border-foreground px-4 py-1 text-xs uppercase tracking-[0.15em] disabled:opacity-50">
                Add {chosen.length || ""}
              </button>
            )}
            <button type="button" onClick={onClose} className="text-xs uppercase tracking-[0.15em] text-muted underline">Cancel</button>
          </span>
        </div>
        {shown.length === 0 ? (
          <p className="text-sm text-muted">No photos here yet — upload or promote some, or tick “All photos”.</p>
        ) : (
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-7">
            {shown.map((a) => (
              <li key={a.id}>
                <button type="button" onClick={() => choose(a)}
                  className={`relative block aspect-square w-full overflow-hidden border-2 ${chosen.includes(a.id) ? "border-accent" : "border-transparent"}`}>
                  <Image src={publicImageUrl(a.key)} alt={a.alt} fill sizes="160px" className="object-cover" />
                  {!hasAlt(a) && <span className="absolute bottom-1 left-1 bg-red-700 px-1 text-[10px] text-white">Add alt</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {needsAlt && (
        <AssetPanel
          key={needsAlt.id}
          asset={needsAlt}
          usedIn={[]}
          onSaved={(saved) => {
            onAssetSaved(saved);
            if (hasAlt(saved)) setNeedsAlt(null);
          }}
          onClose={() => setNeedsAlt(null)}
        />
      )}
    </div>
  );
}
```

- [ ] **Step 3: Create `app/admin/site-photos/GridSlotEditor.tsx`**

```tsx
"use client";

import Image from "next/image";
import { useState } from "react";
import { adminApi } from "@/lib/browserUpload";
import { publicImageUrl } from "@/lib/media";
import { addToTop, moveItem, shuffled, type MediaAsset } from "@/lib/mediaLibrary";
import type { SlotDef } from "@/lib/siteSlots";
import AssetPicker from "./AssetPicker";

// One grid spot: drag (or arrow buttons) to reorder, Shuffle, Add, Remove.
// Every change saves the whole order at once.
export default function GridSlotEditor({
  slot, initialIds, assets, onAssetSaved,
}: {
  slot: SlotDef;
  initialIds: string[];
  assets: MediaAsset[];
  onAssetSaved: (a: MediaAsset) => void;
}) {
  const [ids, setIds] = useState(initialIds);
  const [status, setStatus] = useState<"" | "saving" | "saved" | "error">("");
  const [error, setError] = useState("");
  const [picking, setPicking] = useState(false);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const byId = new Map(assets.map((a) => [a.id, a]));

  async function save(next: string[]) {
    const prev = ids;
    setIds(next);
    setStatus("saving");
    setError("");
    try {
      await adminApi("/api/admin/site-photos/grid", { slot: slot.key, assetIds: next }, "PUT");
      setStatus("saved");
    } catch (err) {
      setIds(prev);
      setStatus("error");
      setError(err instanceof Error ? err.message : "Couldn’t save.");
    }
  }

  const busy = status === "saving";

  return (
    <section className="border border-border p-5">
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <h3 className="text-sm text-foreground">{slot.label}</h3>
        <span className="text-xs text-muted">{ids.length} photos</span>
        <span className="ml-auto flex gap-4 text-xs uppercase tracking-[0.15em]">
          <button type="button" disabled={busy || ids.length < 2} onClick={() => save(shuffled(ids))} className="underline disabled:opacity-50">Shuffle</button>
          <button type="button" disabled={busy} onClick={() => setPicking(true)} className="underline disabled:opacity-50">Add photos</button>
        </span>
      </div>
      {ids.length === 0 ? (
        <p className="text-sm text-muted">Empty — this section is hidden on the site until you add photos.</p>
      ) : (
        <ul className="grid grid-cols-4 gap-2 sm:grid-cols-6 lg:grid-cols-8">
          {ids.map((id, i) => {
            const a = byId.get(id);
            return (
              <li
                key={id}
                draggable={!busy}
                onDragStart={() => setDragFrom(i)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (dragFrom !== null && dragFrom !== i) save(moveItem(ids, dragFrom, i));
                  setDragFrom(null);
                }}
                className="group relative"
              >
                <div className="relative aspect-square overflow-hidden bg-foreground/5">
                  {a && <Image src={publicImageUrl(a.key)} alt={a.alt} fill sizes="120px" className="object-cover" />}
                </div>
                <div className="mt-1 flex justify-between text-[10px] text-muted">
                  <button type="button" aria-label="Move earlier" disabled={busy || i === 0} onClick={() => save(moveItem(ids, i, i - 1))}>←</button>
                  <button type="button" aria-label="Remove from this grid" disabled={busy} onClick={() => save(ids.filter((x) => x !== id))} className="underline">Remove</button>
                  <button type="button" aria-label="Move later" disabled={busy || i === ids.length - 1} onClick={() => save(moveItem(ids, i, i + 1))}>→</button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-3 text-xs text-muted">
        {status === "saving" ? "Saving…" : status === "saved" ? "Saved — live on the site shortly." : ""}
        {status === "error" && <span className="text-red-700">{error}</span>}
      </p>
      {picking && (
        <AssetPicker
          assets={assets}
          category={slot.category}
          exclude={new Set(ids)}
          multiple
          onAssetSaved={onAssetSaved}
          onClose={() => setPicking(false)}
          onPick={(picked) => {
            setPicking(false);
            save(addToTop(ids, picked));
          }}
        />
      )}
    </section>
  );
}
```

- [ ] **Step 4: Create `app/admin/site-photos/SitePhotosEditor.tsx`**

```tsx
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { adminApi } from "@/lib/browserUpload";
import type { MediaAsset } from "@/lib/mediaLibrary";
import { slotsByPage } from "@/lib/siteSlots";
import GridSlotEditor from "./GridSlotEditor";

export type SlotState = { slot: string; assetIds: string[]; focalX: number; focalY: number; mobileAssetId: string | null };

export default function SitePhotosEditor({
  assets: initialAssets, initialSlots, emptySlots,
}: {
  assets: MediaAsset[];
  usage: Record<string, string[]>;
  initialSlots: Record<string, SlotState>;
  emptySlots: string[];
}) {
  const router = useRouter();
  const [assets, setAssets] = useState(initialAssets);
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState("");
  const onAssetSaved = (a: MediaAsset) => setAssets((list) => list.map((x) => (x.id === a.id ? a : x)));

  async function runImport() {
    setImporting(true);
    setImportMessage("");
    try {
      const r = await adminApi<{ assetsAdded: number; gridsFilled: number; fixedFilled: number }>("/api/admin/site-photos/import", {});
      setImportMessage(`Imported ${r.assetsAdded} photos; filled ${r.gridsFilled} galleries and ${r.fixedFilled} fixed spots.`);
      router.refresh();
    } catch (err) {
      setImportMessage(err instanceof Error ? err.message : "Import failed.");
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="space-y-12">
      {emptySlots.length > 0 && (
        <div className="border border-accent p-5 text-sm">
          <p className="text-foreground">{emptySlots.length} spots have no photos yet.</p>
          <p className="mt-1 text-muted">Import fills empty spots with the photos the site used before the library. It never changes spots you&rsquo;ve already set.</p>
          <button type="button" disabled={importing} onClick={runImport}
            className="mt-3 border border-foreground px-5 py-2 text-xs uppercase tracking-[0.2em] hover:bg-foreground hover:text-background disabled:opacity-50">
            {importing ? "Importing…" : "Import current site photos"}
          </button>
          {importMessage && <p className="mt-2 text-muted">{importMessage}</p>}
        </div>
      )}
      {slotsByPage().map(({ page, slots }) => (
        <section key={page}>
          <h2 className="mb-4 font-serif text-2xl italic text-foreground">{page}</h2>
          <div className="space-y-6">
            {slots.map((slot) =>
              slot.kind === "grid" ? (
                <GridSlotEditor
                  key={slot.key}
                  slot={slot}
                  initialIds={initialSlots[slot.key]?.assetIds ?? []}
                  assets={assets}
                  onAssetSaved={onAssetSaved}
                />
              ) : null,
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
```

- [ ] **Step 5: Typecheck, lint, test and smoke-check**

Run: `npx tsc --noEmit && npm run lint && npm test`. Expected: PASS.

Run `npm run dev` and open `/admin/site-photos`. Confirm the page renders, with the import banner showing because no spots are filled. **Don't click Import** in this task; it writes to the real database and the owner runs it.

- [ ] **Step 6: Commit**

```bash
git add app/admin/site-photos
git commit -m "Add Site photos editor for grids

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 11: Service pages read their grids from the library

**Files:**
- Modify: `lib/services.ts`, `components/ServiceLandingPage.tsx`, `app/headshots/page.tsx`, `app/creative-portraits/page.tsx`, `app/boudoir/page.tsx`, `app/music/page.tsx`

**Interfaces:**
- Consumes: `getGrid` (Task 5); `GridSlotKey` (Task 1); `MasonryPhoto` (Task 5).
- Produces:
  - `Service.gridSlot: GridSlotKey`. This replaces `Service.masonryPhotos`.
  - `ServiceLandingPage` props become `{ service: Service; photos: MasonryPhoto[] }`.

- [ ] **Step 1: Update `lib/services.ts`**

- Remove the `HEADSHOTS_MASONRY_PHOTOS, …` import and the `type MasonryPhoto` import.
- Import `import type { GridSlotKey } from "@/lib/siteSlots";`.
- In the `Service` type, replace `masonryPhotos?: MasonryPhoto[];` with `gridSlot: GridSlotKey;`.
- In each service constant, replace the `masonryPhotos:` line:
  - `HEADSHOTS_SERVICE`: `gridSlot: "grid:headshots",`
  - `CREATIVE_PORTRAITS_SERVICE`: `gridSlot: "grid:creative-portraits",`
  - `BOUDOIR_SERVICE`: `gridSlot: "grid:boudoir",`
  - `MUSIC_SERVICE`: `gridSlot: "grid:music",`

- [ ] **Step 2: Update `components/ServiceLandingPage.tsx`**

- Change the signature to `export default function ServiceLandingPage({ service, photos }: { service: Service; photos: MasonryPhoto[] })` and add `import type { MasonryPhoto } from "@/lib/sitePhotoTypes";`.
- Replace
  ```tsx
  {service.masonryPhotos?.length ? (
    <MasonryGallery photos={service.masonryPhotos} />
  ) : null}
  ```
  with
  ```tsx
  {photos.length > 0 ? <MasonryGallery photos={photos} /> : null}
  ```

- [ ] **Step 3: Update each service page**

In each of the four pages, add `import { getGrid } from "@/lib/sitePhotos";`. Inside the default export, load the grid alongside the price. For example, in `app/headshots/page.tsx`:

```tsx
  const s = HEADSHOTS_SERVICE;
  const [price, photos] = await Promise.all([servicePrice(s.appointmentTypeName), getGrid(s.gridSlot)]);
  return (
    <>
      <JsonLd data={[/* unchanged */]} />
      <ServiceLandingPage service={s} photos={photos} />
    </>
  );
```

Do the same in `creative-portraits`, `boudoir` (keep `<AgeGate />` where it is) and `music`. Keep everything else in those files unchanged.

- [ ] **Step 4: Fix the remaining `masonryPhotos` users**

Run `grep -rn "masonryPhotos\b\|\.masonryPhotos" app components lib`. The only remaining users should be `app/page.tsx` (the `BOUDOIR_MASONRY_PHOTOS` card alt, handled in Task 15), `lib/sitePhotosSeed.ts`, `lib/masonryPhotos.ts` and the tests. Fix anything else that reads `service.masonryPhotos`.

- [ ] **Step 5: Run tests, typecheck and build**

Run: `npm test && npx tsc --noEmit && npm run lint`. Expected: PASS.

Then run `npx next build`. Expected: the build succeeds. The database query runs at build time; the service pages show empty grids until the owner imports, which is fine because nothing deploys before the import (see Task 16 and the README).

- [ ] **Step 6: Commit**

```bash
git add lib/services.ts components/ServiceLandingPage.tsx app/headshots/page.tsx app/creative-portraits/page.tsx app/boudoir/page.tsx app/music/page.tsx
git commit -m "Service page galleries read from the media library

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

# Phase 2: promote from client galleries

### Task 12: Release status + promote endpoint

**Files:**
- Create: `lib/releaseStatus.ts`, `app/api/admin/galleries/[slug]/promote/route.ts`
- Test: `tests/releaseStatus.test.ts`

**Interfaces:**
- Consumes: `findGallery`, `notFound`, `serverError`, `GalleryRow` (`lib/galleryAdmin.ts`, which includes `client_name` and `booking_id`); `originalKey` (`lib/galleryStorage.ts`); `checkUpload` (`lib/galleryUploads.ts`); `readPrivateObject` (Task 3); `createLibraryAsset` (Task 4); `namesMatch` (Task 2); `isMediaCategory` (Task 1).
- Produces:
  - `type ReleaseStatus = { kind: "signed"; signedAt: string } | { kind: "missing" } | { kind: "no_booking" }`
  - `resolveReleaseStatus(bookingId: string | null, contracts: ReleaseContractRow[]): ReleaseStatus`
  - `getReleaseStatus(supabase, bookingId: string | null): Promise<ReleaseStatus>`
  - `POST /api/admin/galleries/:slug/promote` with `{ filename, category, alt?, confirmName? }` returns:
    - `{ status: "added", asset }`;
    - `{ status: "exists", assetId }`;
    - **403** `{ error }` when the release is missing and the typed name doesn't match;
    - **400** for a bad file.

- [ ] **Step 1: Write the failing test `tests/releaseStatus.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { resolveReleaseStatus } from "@/lib/releaseStatus";

const row = (o: Partial<{ template_type: string; signed: boolean; signed_at: string | null; voided_at: string | null }>) => ({
  template_type: "model_release", signed: true, signed_at: "2026-11-03T15:00:00Z", voided_at: null, ...o,
});

describe("resolveReleaseStatus", () => {
  it("no booking", () => {
    expect(resolveReleaseStatus(null, [])).toEqual({ kind: "no_booking" });
  });
  it("signed model release", () => {
    expect(resolveReleaseStatus("b", [row({})])).toEqual({ kind: "signed", signedAt: "2026-11-03T15:00:00Z" });
  });
  it("latest signed one wins", () => {
    expect(resolveReleaseStatus("b", [row({ signed_at: "2026-10-01T00:00:00Z" }), row({ signed_at: "2026-11-05T00:00:00Z" })]))
      .toEqual({ kind: "signed", signedAt: "2026-11-05T00:00:00Z" });
  });
  it("voided, unsigned, or other templates don't count", () => {
    expect(resolveReleaseStatus("b", [row({ voided_at: "2026-11-04T00:00:00Z" })])).toEqual({ kind: "missing" });
    expect(resolveReleaseStatus("b", [row({ signed: false, signed_at: null })])).toEqual({ kind: "missing" });
    expect(resolveReleaseStatus("b", [row({ template_type: "boudoir_contract" })])).toEqual({ kind: "missing" });
    expect(resolveReleaseStatus("b", [])).toEqual({ kind: "missing" });
  });
});
```

- [ ] **Step 2: Run and confirm failure**

Run: `npx vitest run tests/releaseStatus.test.ts`. Expected: FAIL.

- [ ] **Step 3: Create `lib/releaseStatus.ts`**

```ts
// Whether a gallery's booking has a signed, non-voided model release —
// checked before promoting client photos to the public site.
import type { SupabaseClient } from "@supabase/supabase-js";

export type ReleaseStatus = { kind: "signed"; signedAt: string } | { kind: "missing" } | { kind: "no_booking" };
export type ReleaseContractRow = { template_type: string; signed: boolean; signed_at: string | null; voided_at: string | null };

export function resolveReleaseStatus(bookingId: string | null, contracts: ReleaseContractRow[]): ReleaseStatus {
  if (!bookingId) return { kind: "no_booking" };
  const signed = contracts
    .filter((c) => c.template_type === "model_release" && c.signed && c.signed_at && !c.voided_at)
    .map((c) => c.signed_at as string)
    .sort();
  return signed.length > 0 ? { kind: "signed", signedAt: signed[signed.length - 1] } : { kind: "missing" };
}

export async function getReleaseStatus(supabase: SupabaseClient, bookingId: string | null): Promise<ReleaseStatus> {
  if (!bookingId) return { kind: "no_booking" };
  const { data, error } = await supabase
    .from("contracts")
    .select("template_type, signed, signed_at, voided_at")
    .eq("booking_id", bookingId);
  if (error) throw error;
  return resolveReleaseStatus(bookingId, (data ?? []) as ReleaseContractRow[]);
}
```

- [ ] **Step 4: Create `app/api/admin/galleries/[slug]/promote/route.ts`**

```ts
import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { findGallery, notFound, serverError } from "@/lib/galleryAdmin";
import { originalKey } from "@/lib/galleryStorage";
import { checkUpload } from "@/lib/galleryUploads";
import { createLibraryAsset } from "@/lib/mediaAssets";
import { isMediaCategory } from "@/lib/mediaLibrary";
import { readPrivateObject } from "@/lib/mediaStorage";
import { namesMatch } from "@/lib/names";
import { getReleaseStatus } from "@/lib/releaseStatus";

// Body: { filename, category, alt?, confirmName? }. One photo per call so a
// big selection never runs into the function time limit; the browser loops.
// The release check is re-done here — the panel's state is never trusted.
export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { slug } = await params;
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const filename = typeof b.filename === "string" ? b.filename : "";
  const alt = typeof b.alt === "string" ? b.alt.slice(0, 400) : "";
  const confirmName = typeof b.confirmName === "string" ? b.confirmName : "";
  const check = checkUpload(filename, 1);
  if (!check.ok || check.isVideo || !check.previewable || !isMediaCategory(b.category)) {
    return Response.json({ error: "Only photos can go on the site." }, { status: 400 });
  }
  const supabase = getSupabaseClient();
  try {
    const gallery = await findGallery(supabase, slug);
    if (!gallery) return notFound();

    const release = await getReleaseStatus(supabase, gallery.booking_id);
    let overrideName: string | null = null;
    if (release.kind !== "signed") {
      if (!namesMatch(confirmName, gallery.client_name)) {
        return Response.json({ error: "Type the client’s name to confirm you have permission." }, { status: 403 });
      }
      overrideName = confirmName.trim().replace(/\s+/g, " ");
    }

    const existing = await supabase
      .from("media_assets")
      .select("id")
      .eq("source_gallery_id", gallery.id)
      .eq("source_filename", filename)
      .maybeSingle();
    if (existing.error) throw existing.error;
    if (existing.data) return Response.json({ status: "exists", assetId: existing.data.id });

    const original = await readPrivateObject(originalKey(slug, filename));
    try {
      const asset = await createLibraryAsset(supabase, {
        original,
        category: b.category,
        alt,
        source: { galleryId: gallery.id, bookingId: gallery.booking_id, filename, clientName: gallery.client_name, overrideName },
      });
      return Response.json({ status: "added", asset });
    } catch (err) {
      if ((err as { code?: string }).code === "23505") {
        return Response.json({ status: "exists" });
      }
      throw err;
    }
  } catch (err) {
    return serverError("Promote to library failed", err);
  }
}
```

Confirm that `originalKey` is exported from `lib/galleryStorage.ts`; it is (line 38). Also confirm that `GalleryRow` has `client_name` and `booking_id`; it does.

- [ ] **Step 5: Run tests, typecheck and lint**

Run: `npm test && npx tsc --noEmit && npm run lint`. Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add lib/releaseStatus.ts tests/releaseStatus.test.ts app/api/admin/galleries/[slug]/promote/route.ts
git commit -m "Add model release check and promote-to-library endpoint

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 13: "Use on site" in the gallery admin

**Files:**
- Create: `app/admin/galleries/[slug]/PromotePanel.tsx`
- Modify: `app/admin/galleries/[slug]/page.tsx`, `app/admin/galleries/[slug]/GalleryPhotos.tsx`

**Interfaces:**
- Consumes: the Task 12 endpoint; `getReleaseStatus` and `ReleaseStatus` (Task 12); `namesMatch` (Task 2); `CATEGORY_LABELS`, `MEDIA_CATEGORIES` (Task 1); `adminApi` (Task 8).
- Produces:
  - `AdminPhoto` gains `previewUrl: string`.
  - `GalleryPhotos` gets new props `{ clientName: string; release: ReleaseStatus | null; promotedFilenames: string[] }`. Here `release: null` means the check failed to load, and the panel treats that as missing.

- [ ] **Step 1: Load the release status and already-promoted files in `page.tsx`**

After the `photos` mapping, add `previewUrl: m.previewUrl,` to each `AdminPhoto`. Then, before the `return`:

```tsx
  let release: ReleaseStatus | null = null;
  try {
    release = await getReleaseStatus(supabase, gallery.booking_id);
  } catch (err) {
    console.error("Release status check failed:", err);
  }
  const { data: promotedRows, error: promotedError } = await supabase
    .from("media_assets")
    .select("source_filename")
    .eq("source_gallery_id", gallery.id);
  if (promotedError) console.error("Promoted photo lookup failed:", promotedError);
  const promotedFilenames = (promotedRows ?? []).map((r) => r.source_filename as string);
```

Pass the new props: `<GalleryPhotos slug={slug} photos={photos} hasZip={fullZip !== null} clientName={gallery.client_name} release={release} promotedFilenames={promotedFilenames} />`. Add the imports `import { getReleaseStatus, type ReleaseStatus } from "@/lib/releaseStatus";`.

- [ ] **Step 2: Create `PromotePanel.tsx`**

```tsx
"use client";

/* eslint-disable @next/next/no-img-element -- signed R2 preview URLs */

import { useState } from "react";
import Link from "next/link";
import { adminApi } from "@/lib/browserUpload";
import { CATEGORY_LABELS, MEDIA_CATEGORIES, type MediaCategory } from "@/lib/mediaLibrary";
import { namesMatch } from "@/lib/names";
import type { ReleaseStatus } from "@/lib/releaseStatus";
import type { AdminPhoto } from "./GalleryPhotos";

type Result = { filename: string; status: "added" | "exists" | "failed"; error?: string };

// Review step before photos are copied into the site library. Copying does
// not publish anything — a photo appears on the site only once placed.
export default function PromotePanel({
  slug, galleryTitle, clientName, release, photos, promoted, onClose, onDone,
}: {
  slug: string;
  galleryTitle: string;
  clientName: string;
  release: ReleaseStatus | null;
  photos: AdminPhoto[];
  promoted: Set<string>;
  onClose: () => void;
  onDone: () => void;
}) {
  const [category, setCategory] = useState<MediaCategory>("general");
  const [alts, setAlts] = useState<Record<string, string>>({});
  const [typed, setTyped] = useState("");
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<Result[]>([]);

  const signed = release?.kind === "signed";
  const confirmed = signed || namesMatch(typed, clientName);
  const todo = photos.filter((p) => !promoted.has(p.filename));

  async function promote(list: AdminPhoto[]) {
    setRunning(true);
    const out: Result[] = [];
    for (const p of list) {
      try {
        const r = await adminApi<{ status: "added" | "exists" }>(`/api/admin/galleries/${slug}/promote`, {
          filename: p.filename,
          category,
          alt: alts[p.filename] ?? "",
          confirmName: signed ? undefined : typed,
        });
        out.push({ filename: p.filename, status: r.status });
      } catch (err) {
        out.push({ filename: p.filename, status: "failed", error: err instanceof Error ? err.message : "Failed." });
      }
      setResults([...out]);
    }
    setRunning(false);
    if (out.some((r) => r.status === "added")) onDone();
  }

  const failed = results.filter((r) => r.status === "failed");

  return (
    <div className="fixed inset-0 z-30 flex items-start justify-center overflow-y-auto bg-black/60 p-6" role="dialog" aria-modal="true">
      <div className="w-full max-w-4xl bg-background p-6">
        <p className="text-xs uppercase tracking-[0.2em] text-muted">Use on site</p>
        <h2 className="mt-1 font-serif text-2xl italic">{clientName} · {galleryTitle}</h2>
        <p className="mt-2 text-sm text-muted">
          These copies go into the library only. Nothing appears on the site until you place it in Site photos.
          Location data is removed.
        </p>

        {release?.kind === "signed" ? (
          <p className="mt-4 border border-accent p-3 text-sm text-accent">
            Model release signed {new Date(release.signedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}.
          </p>
        ) : (
          <div className="mt-4 border border-red-700 p-3 text-sm">
            <p className="text-red-700">
              {release?.kind === "no_booking"
                ? "This gallery isn’t linked to a booking, so there’s no model release on file."
                : release === null
                  ? "Couldn’t check for a model release."
                  : "No signed model release for this booking."}
            </p>
            <label className="mt-2 block text-foreground">
              Type the client&rsquo;s name (<strong>{clientName}</strong>) to confirm you have permission:
              <input value={typed} onChange={(e) => setTyped(e.target.value)} className="mt-1 w-full border border-border bg-background p-2" />
            </label>
          </div>
        )}

        <label className="mt-4 block text-sm">
          Category{" "}
          <select value={category} onChange={(e) => setCategory(e.target.value as MediaCategory)} className="ml-2 border border-border bg-background px-2 py-1">
            {MEDIA_CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
          </select>
        </label>

        <ul className="mt-4 space-y-6">
          {photos.map((p) => {
            const result = results.find((r) => r.filename === p.filename);
            return (
              <li key={p.filename} className="grid gap-3 sm:grid-cols-[2fr_1fr]">
                <img src={p.previewUrl} alt="" className="max-h-[60vh] w-full object-contain bg-foreground/5" />
                <div className="text-sm">
                  <p className="truncate text-muted">{p.filename}</p>
                  {promoted.has(p.filename) ? (
                    <p className="mt-2">Already in library — <Link href="/admin/library" className="underline">open library</Link></p>
                  ) : (
                    <label className="mt-2 block">
                      Alt text (optional now, required before placing)
                      <textarea rows={3} maxLength={400} value={alts[p.filename] ?? ""}
                        onChange={(e) => setAlts((a) => ({ ...a, [p.filename]: e.target.value }))}
                        className="mt-1 w-full border border-border bg-background p-2" />
                    </label>
                  )}
                  {result && (
                    <p className={`mt-2 ${result.status === "failed" ? "text-red-700" : "text-accent"}`}>
                      {result.status === "added" ? "Added to library" : result.status === "exists" ? "Already in library" : result.error}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>

        <div className="sticky bottom-0 mt-6 flex flex-wrap items-center gap-4 border-t border-border bg-background pt-4">
          <button type="button" disabled={!confirmed || running || todo.length === 0} onClick={() => promote(todo)}
            className="border border-foreground px-5 py-2 text-xs uppercase tracking-[0.2em] hover:bg-foreground hover:text-background disabled:opacity-50">
            {running ? "Copying…" : `Add ${todo.length} to library`}
          </button>
          {failed.length > 0 && !running && (
            <button type="button" onClick={() => promote(photos.filter((p) => failed.some((f) => f.filename === p.filename)))}
              className="text-xs uppercase tracking-[0.15em] underline">Retry {failed.length} failed</button>
          )}
          <button type="button" disabled={running} onClick={onClose} className="text-xs uppercase tracking-[0.15em] text-muted underline">
            {results.length > 0 ? "Done" : "Cancel"}
          </button>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 3: Wire it into `GalleryPhotos.tsx`**

- Add `previewUrl: string;` to `AdminPhoto`.
- Accept the new props `clientName`, `release` and `promotedFilenames`, plus `galleryTitle` (pass `gallery.title` from `page.tsx` too).
- Add state: `const [promoting, setPromoting] = useState(false);`.
- In the sticky selection bar, before the remove controls, add:

```tsx
            {(() => {
              const photosSelected = photos.filter((p) => selected.has(p.filename) && !p.isVideo);
              return (
                <button
                  type="button"
                  disabled={photosSelected.length === 0}
                  onClick={() => setPromoting(true)}
                  title={photosSelected.length === 0 ? "Videos can’t go in the site library" : undefined}
                  className="border border-foreground px-4 py-2 text-xs uppercase tracking-[0.15em] text-foreground hover:bg-foreground hover:text-background disabled:opacity-50"
                >
                  Use on site ({photosSelected.length})
                </button>
              );
            })()}
```

- Show a small "On site library" badge on tiles whose filename is in `promotedFilenames`. Put it at the bottom left, styled like the favorite badge.
- Render the panel at the end of the component:

```tsx
      {promoting && (
        <PromotePanel
          slug={slug}
          galleryTitle={galleryTitle}
          clientName={clientName}
          release={release}
          photos={photos.filter((p) => selected.has(p.filename) && !p.isVideo)}
          promoted={new Set(promotedFilenames)}
          onClose={() => setPromoting(false)}
          onDone={() => router.refresh()}
        />
      )}
```

- Update the `page.tsx` call to pass `galleryTitle={gallery.title}`.

- [ ] **Step 4: Typecheck, lint, test and smoke-check**

Run: `npx tsc --noEmit && npm run lint && npm test`. Expected: PASS.

Run `npm run dev` and open any gallery in admin. Select a photo and confirm the panel opens with the release state. **Close it without promoting.** Promoting writes to the real public bucket, and the owner tests it live.

- [ ] **Step 5: Commit**

```bash
git add app/admin/galleries/[slug]
git commit -m "Add Use on site promotion from client galleries

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

# Phase 3: fixed spots

### Task 14: Fixed spot editor (focal point + phone image)

**Files:**
- Create: `app/admin/site-photos/FixedSlotEditor.tsx`
- Modify: `app/admin/site-photos/SitePhotosEditor.tsx`

**Interfaces:**
- Consumes: `PUT /api/admin/site-photos/fixed` (Task 9); `AssetPicker` (Task 10); `SlotState` (Task 10); `focalToObjectPosition`, `clampFocal` (Task 2).
- Produces: a fixed spot card. It has no remove action, only Replace.

- [ ] **Step 1: Create `FixedSlotEditor.tsx`**

```tsx
"use client";

/* eslint-disable @next/next/no-img-element -- click target needs the raw rendered box */

import Image from "next/image";
import { useState, type MouseEvent } from "react";
import { adminApi } from "@/lib/browserUpload";
import { publicImageUrl } from "@/lib/media";
import { clampFocal, focalToObjectPosition, type MediaAsset } from "@/lib/mediaLibrary";
import type { SlotDef } from "@/lib/siteSlots";
import AssetPicker from "./AssetPicker";
import type { SlotState } from "./SitePhotosEditor";

// One fixed spot: Replace (never empty), click to set the focal point with
// a desktop + phone preview, and an optional separate phone image.
export default function FixedSlotEditor({
  slot, initial, assets, onAssetSaved,
}: {
  slot: SlotDef;
  initial: SlotState | undefined;
  assets: MediaAsset[];
  onAssetSaved: (a: MediaAsset) => void;
}) {
  const [assetId, setAssetId] = useState(initial?.assetIds[0] ?? null);
  const [focal, setFocal] = useState({ x: initial?.focalX ?? 50, y: initial?.focalY ?? 50 });
  const [mobileId, setMobileId] = useState<string | null>(initial?.mobileAssetId ?? null);
  const [picking, setPicking] = useState<"main" | "mobile" | null>(null);
  const [status, setStatus] = useState("");
  const byId = new Map(assets.map((a) => [a.id, a]));
  const asset = assetId ? byId.get(assetId) : undefined;
  const mobile = mobileId ? byId.get(mobileId) : undefined;
  const position = focalToObjectPosition(focal.x, focal.y);

  function pickFocal(e: MouseEvent<HTMLImageElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    setFocal({ x: clampFocal(((e.clientX - r.left) / r.width) * 100), y: clampFocal(((e.clientY - r.top) / r.height) * 100) });
  }

  async function save(next: { assetId: string; focal: { x: number; y: number }; mobileId: string | null }) {
    setStatus("Saving…");
    try {
      await adminApi("/api/admin/site-photos/fixed", {
        slot: slot.key, assetId: next.assetId, focalX: next.focal.x, focalY: next.focal.y, mobileAssetId: next.mobileId,
      }, "PUT");
      setStatus("Saved — live on the site shortly.");
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Couldn’t save.");
    }
  }

  return (
    <section className="border border-border p-5">
      <div className="mb-4 flex flex-wrap items-center gap-4">
        <h3 className="text-sm text-foreground">{slot.label}</h3>
        <span className="ml-auto flex gap-4 text-xs uppercase tracking-[0.15em]">
          <button type="button" onClick={() => setPicking("main")} className="underline">{asset ? "Replace" : "Choose photo"}</button>
        </span>
      </div>
      {!asset ? (
        <p className="text-sm text-muted">No photo yet.</p>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1fr_auto]">
          <div>
            <p className="mb-2 text-xs text-muted">Click the subject to set the focal point.</p>
            <div className="relative inline-block">
              <img src={publicImageUrl(asset.key)} alt={asset.alt} onClick={pickFocal} className="max-h-80 w-auto cursor-crosshair" />
              <span aria-hidden className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow"
                style={{ left: `${focal.x}%`, top: `${focal.y}%` }} />
            </div>
          </div>
          <div className="flex gap-4">
            <figure>
              <div className="relative h-36 w-64 overflow-hidden bg-foreground/5">
                <Image src={publicImageUrl(asset.key)} alt="" fill sizes="256px" className="object-cover" style={{ objectPosition: position }} />
              </div>
              <figcaption className="mt-1 text-[10px] text-muted">Desktop</figcaption>
            </figure>
            <figure>
              <div className="relative h-36 w-20 overflow-hidden bg-foreground/5">
                <Image src={publicImageUrl((mobile ?? asset).key)} alt="" fill sizes="80px" className="object-cover"
                  style={{ objectPosition: mobile ? undefined : position }} />
              </div>
              <figcaption className="mt-1 text-[10px] text-muted">Phone</figcaption>
            </figure>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs uppercase tracking-[0.15em] lg:col-span-2">
            <button type="button" onClick={() => save({ assetId: asset.id, focal, mobileId })}
              className="border border-foreground px-4 py-2 hover:bg-foreground hover:text-background">Save focal point</button>
            <button type="button" onClick={() => setPicking("mobile")} className="underline">
              {mobile ? "Change phone image" : "Use a separate phone image"}
            </button>
            {mobile && (
              <button type="button" onClick={() => { setMobileId(null); save({ assetId: asset.id, focal, mobileId: null }); }} className="underline">
                Remove phone image
              </button>
            )}
            <span className="normal-case tracking-normal text-muted">{status}</span>
          </div>
        </div>
      )}
      {picking && (
        <AssetPicker
          assets={assets}
          category={slot.category}
          exclude={new Set([assetId, mobileId].filter((x): x is string => !!x))}
          multiple={false}
          onAssetSaved={onAssetSaved}
          onClose={() => setPicking(null)}
          onPick={([id]) => {
            const which = picking;
            setPicking(null);
            if (which === "main") {
              const nextFocal = { x: 50, y: 50 };
              setAssetId(id);
              setFocal(nextFocal);
              save({ assetId: id, focal: nextFocal, mobileId });
            } else if (assetId) {
              setMobileId(id);
              save({ assetId, focal, mobileId: id });
            }
          }}
        />
      )}
    </section>
  );
}
```

- [ ] **Step 2: Render fixed spots in `SitePhotosEditor.tsx`**

Import `FixedSlotEditor`. Replace the `: null` branch of the slot map with:

```tsx
              ) : (
                <FixedSlotEditor key={slot.key} slot={slot} initial={initialSlots[slot.key]} assets={assets} onAssetSaved={onAssetSaved} />
              ),
```

- [ ] **Step 3: Typecheck, lint, test and smoke-check**

Run: `npx tsc --noEmit && npm run lint && npm test`. Expected: PASS. Run `npm run dev`, open `/admin/site-photos` and confirm the fixed spot cards render, showing "No photo yet." Don't save anything.

- [ ] **Step 4: Commit**

```bash
git add app/admin/site-photos
git commit -m "Add fixed spot editor with focal point and phone image

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 15: Pages read fixed spots

**Files:**
- Modify: `lib/services.ts`, `components/ServiceLandingPage.tsx`, `app/{headshots,creative-portraits,boudoir,music}/page.tsx`, `app/page.tsx`, `app/about/page.tsx`, `lib/jsonLd.ts`, `tests/galleryAlts.test.ts`, `tests/jsonLd.test.ts`
- Test: extend `tests/sitePhotos.test.ts`

**Interfaces:**
- Consumes: `getFixed`, `FixedPhoto` (Task 5); `FixedSlotKey` (Task 1); `ogImageFromOriginal`, `DEFAULT_OG_IMAGE` (`lib/seo.ts`).
- Produces:
  - `Service.bannerSlot: FixedSlotKey`. This replaces `heroImageUrl`, `heroImageSize`, `heroImagePosition`, `mobileHeroImageUrl` and `heroImageAlt`.
  - `bannerOgImage(banner: FixedPhoto | null): OgImage` (from `lib/services.ts`). This replaces `serviceOgImage`.
  - `ServiceLandingPage` props: `{ service; photos; banner: FixedPhoto | null }`
  - `personJsonLd(image?: string): object`
  - `cardImage(photo: FixedPhoto | null): { src: string; alt: string; position?: string } | null` (pure, in `lib/sitePhotos.ts`)

- [ ] **Step 1: Add a failing test for `cardImage` to `tests/sitePhotos.test.ts`**

```ts
import { cardImage } from "@/lib/sitePhotos";

describe("cardImage", () => {
  const base = toFixedPhoto({ focal_x: 58, focal_y: 50, asset: a("boudoir/x.jpg"), mobile: null });
  it("uses the main image with its focal point when there's no phone image", () => {
    expect(cardImage(base)).toEqual({ src: base.src, alt: base.alt, position: "58% 50%" });
  });
  it("prefers the phone (portrait) crop, centred", () => {
    const withMobile = toFixedPhoto({ focal_x: 50, focal_y: 10, asset: a("headshots/lucas.jpg"), mobile: a("mobile/headshots/lucas.jpg") });
    expect(cardImage(withMobile)).toEqual({ src: withMobile.mobile!.src, alt: withMobile.mobile!.alt });
  });
  it("null in, null out", () => {
    expect(cardImage(null)).toBeNull();
  });
});
```

Run `npx vitest run tests/sitePhotos.test.ts`. Expected: FAIL.

- [ ] **Step 2: Add `cardImage` to `lib/sitePhotos.ts`**

```ts
// Home-page service cards are a 4:5 portrait crop: prefer the slot's phone
// image (already portrait), otherwise the main image framed by its focal point.
export function cardImage(photo: FixedPhoto | null): { src: string; alt: string; position?: string } | null {
  if (!photo) return null;
  if (photo.mobile) return { src: photo.mobile.src, alt: photo.mobile.alt };
  return { src: photo.src, alt: photo.alt, position: photo.objectPosition };
}
```

Run the test again. Expected: PASS.

- [ ] **Step 3: Update `lib/services.ts`**

- Remove the five `heroImage*`/`mobileHeroImageUrl` fields from the `Service` type and every constant, along with their comments. Remove the `publicImageUrl` import if nothing else uses it.
- Add `bannerSlot: FixedSlotKey;` to the type, and set it on each constant: `"banner:headshots"`, `"banner:creative-portraits"`, `"banner:boudoir"`, `"banner:music"`.
- Replace `serviceOgImage` with:

```ts
import { DEFAULT_OG_IMAGE } from "@/lib/seo";
import type { FixedPhoto } from "@/lib/sitePhotoTypes";

// Banner photo as the page's social-share image, resized via the Next image
// optimizer. Never used for boudoir (nude imagery must not appear in link
// previews — see the SEO spec); falls back to the brand image if empty.
export function bannerOgImage(banner: FixedPhoto | null): OgImage {
  if (!banner) return DEFAULT_OG_IMAGE;
  return ogImageFromOriginal(banner.src, banner.width, banner.height, banner.alt);
}
```

Merge the `DEFAULT_OG_IMAGE` import into the existing `@/lib/seo` import line.

- [ ] **Step 4: Update `components/ServiceLandingPage.tsx`**

Make the signature `({ service, photos, banner }: { service: Service; photos: MasonryPhoto[]; banner: FixedPhoto | null })` and replace the `<HeroImage … />` element with:

```tsx
        {banner && (
          <HeroImage
            src={banner.src}
            mobileSrc={banner.mobile?.src}
            alt={banner.alt}
            eager
            quality={90}
            objectPosition={banner.mobile ? undefined : banner.objectPosition}
          />
        )}
```

Phone crops are already framed on the subject, so the focal point only positions the main image. That matches today's behavior.

Update `components/HeroImage.tsx`'s `objectPosition` comment to: `// Framing for the main image; omitted when a separate phone crop is set.` Then confirm that `HeroImage` applies `objectPosition` to the `<img>`. It does, through `style`.

- [ ] **Step 5: Update the four service pages**

In each one, make `generateMetadata` async (skip this for boudoir, which keeps `pageMetadata("boudoir")`) and load the banner. For example, in `app/headshots/page.tsx`:

```tsx
import { getFixed, getGrid } from "@/lib/sitePhotos";
import { HEADSHOTS_SERVICE, bannerOgImage } from "@/lib/services";

export async function generateMetadata(): Promise<Metadata> {
  return pageMetadata("headshots", bannerOgImage(await getFixed(HEADSHOTS_SERVICE.bannerSlot)));
}

export const revalidate = 300;

export default async function HeadshotsPage() {
  const s = HEADSHOTS_SERVICE;
  const [price, photos, banner] = await Promise.all([
    servicePrice(s.appointmentTypeName), getGrid(s.gridSlot), getFixed(s.bannerSlot),
  ]);
  return (
    <>
      <JsonLd data={[serviceJsonLd({ name: s.appointmentTypeName, description: s.description, path: ROUTES.headshots.path, image: bannerOgImage(banner).url, startingPriceCents: price }), breadcrumbJsonLd("headshots")]} />
      <ServiceLandingPage service={s} photos={photos} banner={banner} />
    </>
  );
}
```

Apply the same pattern to `creative-portraits` and `music`, using their own route keys. For `boudoir`, keep `generateMetadata` and its JSON-LD `image: DEFAULT_OG_IMAGE.url` exactly as they are, and only add `getFixed(s.bannerSlot)` to the `Promise.all` and `banner={banner}` to the component.

`getFixed` is called twice per render (once for metadata, once for the page). Wrap both `getGrid` and `getFixed` in React's `cache()` in `lib/sitePhotos.ts` so they're deduplicated within a request:

```ts
import { cache } from "react";
export const getGrid = cache(async (slot: GridSlotKey): Promise<MasonryPhoto[]> => { /* body unchanged */ });
export const getFixed = cache(async (slot: FixedSlotKey): Promise<FixedPhoto | null> => { /* body unchanged */ });
```

- [ ] **Step 6: Update `app/page.tsx`**

- Remove the `BOUDOIR_MASONRY_PHOTOS` import, `BOUDOIR_CARD_KEY` and `BOUDOIR_CARD_ALT`.
- Import `getFixed` and `cardImage` from `@/lib/sitePhotos`.
- In `Home()`, load all the fixed spots at once:

```tsx
  const [heroPhoto, secondPhoto, boudoirCard, headshotsBanner, creativeBanner, musicBanner] = await Promise.all([
    getFixed("hero:home"), getFixed("hero:home-second"), getFixed("card:home-boudoir"),
    getFixed("banner:headshots"), getFixed("banner:creative-portraits"), getFixed("banner:music"),
  ]);
```

- Change `serviceCard` to take the image directly: `const serviceCard = (service: Service, image: ServiceCard["image"]): ServiceCard => ({ …, image });`. The cards become:
  - `serviceCard(CREATIVE_PORTRAITS_SERVICE, cardImage(creativeBanner))`
  - `serviceCard(HEADSHOTS_SERVICE, cardImage(headshotsBanner))`
  - `serviceCard(BOUDOIR_SERVICE, cardImage(boudoirCard))`, keeping the comment explaining why boudoir uses its own card image
  - `serviceCard(MUSIC_SERVICE, cardImage(musicBanner))`
- Hero: replace the `<HeroImage src={publicImageUrl("hero.jpg", …)} … />` with

```tsx
        {heroPhoto && (
          <HeroImage
            src={heroPhoto.src}
            mobileSrc={heroPhoto.mobile?.src}
            alt={heroPhoto.alt}
            quality={90}
            eager
            objectPosition={heroPhoto.mobile ? undefined : heroPhoto.objectPosition}
          />
        )}
```

  Do the same for the "Work" section, using `secondPhoto` without `eager`. Keep the quality-90 comments.
- Keep the `publicImageUrl` import; the Films card still uses it.

- [ ] **Step 7: Update About and the search-engine data**

In `lib/jsonLd.ts`, change `personJsonLd()` to `personJsonLd(image?: string)` and its `image:` line to `...(image ? { image } : {}),`. Remove the `publicImageUrl` import if it's now unused.

In `app/about/page.tsx`:

```tsx
import { DEFAULT_OG_IMAGE, ogImageFromOriginal, pageMetadata } from "@/lib/seo";
import { getFixed } from "@/lib/sitePhotos";

export async function generateMetadata(): Promise<Metadata> {
  const p = await getFixed("about:portrait");
  return pageMetadata("about", p ? ogImageFromOriginal(p.src, p.width, p.height, p.alt) : DEFAULT_OG_IMAGE);
}

export const revalidate = 300;

export default async function AboutPage() {
  const portrait = await getFixed("about:portrait");
  // …
      <JsonLd data={[personJsonLd(portrait?.src), breadcrumbJsonLd("about")]} />
      <div className="relative order-1 aspect-[2/3] w-full overflow-hidden lg:order-2">
        {portrait && (
          <Image src={portrait.src} alt={portrait.alt} fill quality={90} className="object-cover"
            style={{ objectPosition: portrait.objectPosition }} sizes="(min-width: 1024px) 460px, 100vw" />
        )}
      </div>
```

Remove the `publicImageUrl` import.

- [ ] **Step 8: Update tests that referenced the removed fields**

- `tests/galleryAlts.test.ts`: replace the `BOUDOIR_SERVICE.heroImageAlt` assertions with the seed's boudoir banner:

```ts
import { SEED_FIXED } from "@/lib/sitePhotosSeed";
// …
    const banner = SEED_FIXED.find((f) => f.slot === "banner:boudoir")!;
    expect(banner.alt.length).toBeLessThanOrEqual(160);
    expect(banner.alt).not.toBe("Fine art boudoir photography session in Columbia, Missouri.");
```

  Then drop the `BOUDOIR_SERVICE` import.
- `tests/jsonLd.test.ts`: add `expect(personJsonLd("https://x/y.jpg")).toMatchObject({ image: "https://x/y.jpg" });` and `expect(personJsonLd()).not.toHaveProperty("image");`.
- Run `grep -rn "serviceOgImage\|heroImageUrl\|mobileHeroImageUrl\|heroImageAlt\|heroImageSize\|heroImagePosition" app components lib tests`. Expected: no matches.

- [ ] **Step 9: Run tests, typecheck, lint and build**

Run: `npm test && npx tsc --noEmit && npm run lint && npx next build`. Expected: PASS, and the build succeeds.

- [ ] **Step 10: Commit**

```bash
git add lib components app tests
git commit -m "Home, service banners and About read fixed spots from the library

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 16: Cleanup, docs, owner setup

**Files:**
- Modify: `lib/sitePhotosSeed.ts` (it takes over the arrays), `tests/galleryAlts.test.ts`, `tests/sitePhotosMigration.test.ts`, `lib/media.ts`, `components/MasonryGallery.tsx` (comment), `package.json`, `README.md`
- Delete: `lib/masonryPhotos.ts`, `scripts/uploadImage.mjs`

- [ ] **Step 1: Move the arrays into the seed file**

- Move the four `*_MASONRY_PHOTOS` arrays verbatim from `lib/masonryPhotos.ts` into `lib/sitePhotosSeed.ts`, above `SEED_GRIDS`.
- Keep their names and the `publicImageUrl` import they need, and type them as `MasonryPhoto[]` imported from `@/lib/sitePhotoTypes`.
- Delete `lib/masonryPhotos.ts`.
- Point `tests/galleryAlts.test.ts` and `tests/sitePhotosMigration.test.ts` at `@/lib/sitePhotosSeed`.
- Run `grep -rn "lib/masonryPhotos" app components lib tests scripts`. Expected: no matches.

- [ ] **Step 2: Retire the upload script**

- Delete `scripts/uploadImage.mjs`.
- Remove the `"image:upload"` line from `package.json`.
- Run `grep -rn "@anthropic-ai/sdk" app components lib scripts tests`. If nothing matches, remove `@anthropic-ai/sdk` from `devDependencies` and run `npm install` so the lockfile updates.
- In `lib/media.ts`:
  - drop the `version` parameter and the comment paragraph about manual cache-busting;
  - make the comment say that new photos are added through Admin → Library;
  - run `grep -rn "publicImageUrl([^)]*," app components lib` first and confirm it finds no callers that pass a version.

  Also update the `MasonryGallery.tsx` comment that mentions "masonryPhotos.ts arrays are hand-shuffled" so it says the order is set in Admin → Site photos.

- [ ] **Step 3: Update `README.md`**

Replace the section that documents `npm run image:upload` with a "Site photos" section that covers:

- **Admin → Library:** upload photos (JPG, PNG, WebP or AVIF up to 96 MB, with location data removed), edit alt text, category and tags, and see where each photo is used.
- **Admin → Galleries → [gallery] → select → Use on site:** copies photos into the library after a model-release check. Without a signed release, you type the client's name to confirm, and that override is recorded.
- **Admin → Site photos:** edit the grids (drag, Shuffle, Add, Remove) and the fixed spots (Replace, focal point, optional phone image). Changes go live within seconds.
- **Owner setup, done once:**
  1. The SQL in `supabase/schema.sql` under "Media library + site photos". Already run on 2026-12-09.
  2. An R2 lifecycle rule on the private bucket that deletes `library-incoming/` objects after 1 day.
  3. The Vercel env vars `R2_PUBLIC_ACCESS_KEY_ID`, `R2_PUBLIC_SECRET_ACCESS_KEY` and `R2_PUBLIC_BUCKET_NAME`.
  4. Before deploying this to production, run `npm run dev` locally and click **Import current site photos** in Admin → Site photos. This fills every spot from the old hardcoded lists, so production never shows empty spots. It's safe to run more than once.
- **Deleting a migrated photo** (`hero.jpg`, `headshots/…`) removes it from the library but leaves the file in R2.

- [ ] **Step 4: Run tests, typecheck, lint and build**

Run: `npm test && npx tsc --noEmit && npm run lint && npx next build`. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -A lib tests scripts package.json package-lock.json README.md components
git commit -m "Retire hardcoded site photo lists and upload script

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

`git add -A` on those paths also stages the deletions. Check `git status` first and make sure nothing outside this plan is staged.
