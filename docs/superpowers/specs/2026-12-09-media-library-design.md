# Media Library and Site Photos: Design

**Date:** 2026-12-09
**Status:** Approved in brainstorming. Awaiting spec review.

## Goal

The site's photos become a media library you manage in the admin, the way Pixieset works. You can upload photos directly or promote them from a client gallery, then choose where each one appears on the site. No code edit and no redeploy is needed.

Today, about 77 grid photos are hardcoded in `lib/masonryPhotos.ts`. The fixed images (home hero, home second image, home boudoir card, the four service banners and the About portrait) are hardcoded in `app/page.tsx`, `lib/services.ts`, `app/about/page.tsx` and `lib/jsonLd.ts`. All of them are added through `npm run image:upload`.

## Scope

- **Phase 1:** the library, the placements, and the grids on the four service pages.
- **Phase 2:** promoting photos from client galleries, with a check for a signed model release.
- **Phase 3:** the fixed spots (home hero, home second image, home boudoir card, the four service banners and the About portrait), each with a focal point and an optional phone image.

**Out of scope:**
- Films and videos: they already live in the `videos` table with their own tooling.
- AI-drafted alt text: it would be a third-party service.
- Watermarks.
- Sharing the library with other sites.

## Decisions made in brainstorming

| Topic | Decision |
|---|---|
| Missing model release | A warning you can override. The review panel always shows the selected photos at full size. Typing the client's name confirms an override, and the override is recorded on the photo. |
| Guarding against misclicks | Promoting only copies a photo into the library under a random, unguessable file name. Nothing public links to it until you place it. |
| Phone versions of fixed images | A focal point by default, plus an optional separate phone image for each spot. |
| Grid order | Drag to reorder, plus a Shuffle button that randomizes once and saves. New photos go to the top of the grid. |
| Organization | Each photo has one category (headshots, creative_portraits, boudoir, music or general) and any number of free tags. |
| Alt text | Written by hand. It's required before a photo can be placed. |
| Storage approach | Two Supabase tables plus the site's existing page caching and refresh pattern. The other options considered were a JSON file in R2, or having the admin edit the TypeScript files. |

## Data model

Both tables are added to `supabase/schema.sql` with `create table if not exists`. Row-level security is on with no policies, and access goes only through the service-role client, the same as every other table.

### `media_assets`

| Column | Type | Notes |
|---|---|---|
| `id` | uuid pk | `gen_random_uuid()` |
| `key` | text not null unique | Object key in the public bucket (`zkjfilms-public`). New photos use `library/<uuid>.jpg`. Migrated photos keep their current keys. |
| `width`, `height` | int not null | Measured after processing. |
| `alt` | text not null default `''` | Empty means "missing alt." |
| `category` | text not null | A check constraint limits it to `headshots`, `creative_portraits`, `boudoir`, `music` or `general`. |
| `tags` | text[] not null default `'{}'` | Stored lowercased and trimmed. |
| `source_gallery_id` | uuid null, references `galleries(id)` on delete set null | |
| `source_booking_id` | uuid null, references `bookings(id)` on delete set null | |
| `source_filename` | text null | The original's filename in the gallery. |
| `source_client_name` | text null | Copied as text when the photo is promoted, so it stays visible after the gallery is deleted. |
| `release_override_at` | timestamptz null | Set when a photo is promoted without a signed release. |
| `release_override_name` | text null | The client name you typed to confirm the override. |
| `created_at` | timestamptz not null default now() | |

- A unique index on `(source_gallery_id, source_filename)`, partial: `where source_gallery_id is not null`. A gallery photo can be in the library only once.
- An index on `category`.

### `media_placements`

| Column | Type | Notes |
|---|---|---|
| `id` | uuid pk | |
| `slot` | text not null | Checked against the slot registry in code. |
| `asset_id` | uuid not null, references `media_assets(id)` **on delete restrict** | A photo that's in use can't be deleted. |
| `position` | int not null default 0 | Order within a grid. Always 0 for fixed spots. |
| `focal_x`, `focal_y` | smallint not null default 50 | A check constraint limits them to 0–100. Used only by fixed spots. |
| `mobile_asset_id` | uuid null, references `media_assets(id)` on delete restrict | Only for fixed spots. |
| `updated_at` | timestamptz not null default now() | |

- A unique index on `(slot, asset_id)`: a photo appears at most once in a given grid.
- An index on `(slot, position)`.
- A fixed spot has exactly one row. The save action enforces this, not the database.

### Slot registry (`lib/siteSlots.ts`)

The list of spots is fixed in code. Each entry has:
- a key;
- a kind, `grid` or `fixed`;
- a label for the admin;
- a default category, used to filter the picker;
- the paths to refresh after a save.

| Slot | Kind | Default category | Refreshes |
|---|---|---|---|
| `grid:headshots` | grid | headshots | `/headshots` |
| `grid:creative-portraits` | grid | creative_portraits | `/creative-portraits` |
| `grid:boudoir` | grid | boudoir | `/boudoir` |
| `grid:music` | grid | music | `/music` |
| `hero:home` | fixed | general | `/` |
| `hero:home-second` | fixed | general | `/` |
| `card:home-boudoir` | fixed | boudoir | `/` |
| `banner:headshots` | fixed | headshots | `/headshots`, `/` |
| `banner:creative-portraits` | fixed | creative_portraits | `/creative-portraits`, `/` |
| `banner:boudoir` | fixed | boudoir | `/boudoir`, `/` |
| `banner:music` | fixed | music | `/music`, `/` |
| `about:portrait` | fixed | general | `/about`, `/` |

The `/` refreshes cover the home page's use of banners and its search-engine data. While building, confirm which service data the home page actually reads, and trim the refresh lists to match.

## Image processing (`lib/mediaProcessing.ts`)

There's one pipeline for both direct uploads and promotion:

1. Read the source's bytes.
2. Process with `sharp`:
   - `.rotate()` to apply the camera's rotation;
   - resize so the longest side is 4096px, never enlarging. The full-bleed home heroes need a 3840px-wide source to stay sharp on large retina screens, so 2560 would be too small;
   - `.jpeg({ quality: 85, mozjpeg: true })`;
   - `.withIccProfile('srgb')`. sharp drops all other file data by default, so this keeps only the color profile. That removes the GPS location, camera serial number and similar fields.
3. Upload the result to the public bucket as `library/<crypto.randomUUID()>.jpg` with `Cache-Control: public, max-age=31536000, immutable`.
4. Insert the `media_assets` row. If the insert fails, delete the uploaded object.

The processing settings are exported as constants so tests can check them.

## Phase 1: library, grids, migration

### Direct upload (Admin → Library)

- **Reuse the uploader.** The direct-upload flow uses the same pattern as `GalleryUploader.tsx` and `lib/galleryStorage.ts`: single PUTs to a signed URL, or multipart for large files. Factor the shared client logic out of the gallery uploader rather than duplicating it.
- **Size limit.** Library uploads are photos only (JPG, PNG, WebP or AVIF), up to 96 MB, sent as a single PUT. Multipart isn't needed at that size.
- **Holding area.** Originals go to the private bucket under `library-incoming/<uuid>/<filename>`. After the upload, a server action processes the file into the library and then deletes the incoming object.
- **Cleanup rule.** The owner adds an R2 lifecycle rule that deletes `library-incoming/` objects after 1 day. It's documented in the README. Its job is to clean up abandoned uploads.
- **Category before upload.** The upload form asks for a category first; it applies to the whole batch. Alt text is filled in afterwards.

### Library page (`/admin/library`)

- **Grid and filters.** A thumbnail grid using next/image, with filters for:
  - category;
  - tag;
  - source: client gallery or direct upload;
  - not placed anywhere;
  - missing alt text.
- **Bulk actions.** Select several photos, then set their category or add or remove tags.
- **Detail panel.** Shows:
  - the image, with its alt text, category and tags (all editable);
  - where it came from: a link to the gallery if it still exists, the client name, and a link to the booking;
  - any release-override note, with its date and the name that was typed;
  - "Used on": the list of spots it's in;
  - Delete. This is disabled while the photo is placed somewhere, and the panel names those spots. Deleting removes the row first, then the R2 object.

### Site photos editor (`/admin/site-photos`)

- **Layout.** Spots are grouped by page: Home, Headshots, Creative portraits, Boudoir, Music and About. Add it to the grouped admin nav.
- **Grid spots.**
  - Thumbnails in their current order, with drag to reorder.
  - Shuffle: randomizes the order once and saves it.
  - Add: opens the picker. New photos go to position 0.
  - Remove from grid: deletes the placement only. The photo stays in the library.
- **Saving a grid order.** A Postgres function `set_grid_order(p_slot text, p_asset_ids uuid[])` replaces the spot's placements in one transaction, which avoids half-saved orders.
- **Picker.**
  - Opens filtered to the spot's default category, with an "All photos" toggle and tag search.
  - It hides photos already in the grid.
  - A photo with empty alt text can't be placed; the picker prompts for alt text inline before adding it.
- **After every save,** the editor calls `revalidatePath` on the spot's paths.

### Public reads (`lib/sitePhotos.ts`)

- `getGrid(slot)` returns `MasonryPhoto[]`, the existing type: `key`, `width`, `height`, `alt` and `src` built with `publicImageUrl(key)`. The masonry grid is unchanged.
- The four service pages read their grids through `getGrid`. Their `revalidate = 300` already exists.
- An empty grid hides the masonry section.

### Migration

- **Admin button.** An "Import current site photos" button on `/admin/site-photos`, shown only while the library is empty or a spot is unfilled, runs the move-over as a server action. It's a button rather than a script because a plain Node script can't import the TypeScript photo lists. The logic lives in `lib/sitePhotosMigration.ts`, so it can be tested. It imports the current hardcoded data and creates the following:
  - one `media_assets` row per unique key, keeping its key, width, height and alt text, with the category taken from its list;
  - grid placements in the current array order.
- **Idempotent.** It upserts on `key`, and skips placements that already exist.
- **Parity check.** A Vitest test asserts that for each grid, the migration's output matches the current arrays in order, count and alt text. This test runs before the hardcoded arrays are deleted.
- **Fixed spots** are migrated in Phase 3, alongside their code changes.
- **Width and height for fixed images.** The fixed images aren't in `masonryPhotos.ts`, except the boudoir card. The script fetches each one and reads its size with sharp.

## Phase 2: promotion from client galleries

### Gallery selection

- `app/admin/galleries/[slug]/GalleryPhotos.tsx` gets a Select mode with checkboxes. Videos aren't selectable.
- "Use on site (N)" opens the review panel.

### Release status (`lib/releaseStatus.ts`)

`getReleaseStatus(galleryId)` returns one of:
- `{ kind: "signed", signedAt }`: the gallery's `booking_id` has a `contracts` row with `template_type = 'model_release'`, `signed = true` and `voided_at is null`;
- `{ kind: "missing" }`: the booking exists but has no signed release;
- `{ kind: "no_booking" }`: the gallery has no `booking_id`.

Implement this as a pure function over the fetched rows, so it can be unit-tested.

### Review panel

- **Photos.** The selected photos at full size, using the gallery's existing large preview URLs, plus the client name and gallery title.
- **Category.** One dropdown for the batch, defaulting to `general`. Optional alt text for each photo.
- **Release status:**
  - Signed: a green "Model release signed {date}." The Promote button is enabled.
  - Missing or no booking: a red warning, "No signed model release for this booking" or "This gallery isn't linked to a booking." A text field asks you to type the client's name to confirm you have permission. Promote stays disabled until the typed text matches `galleries.client_name`, ignoring capitalization and extra spaces (a new `namesMatch` helper in `lib/names.ts`).
- **Already in the library.** Photos already promoted are marked "Already in library," with a link, and are skipped.

### Promote action

- Each photo is processed on its own:
  1. Read the original from the private bucket using `originalKey(slug, filename)`.
  2. Run it through the processing pipeline.
  3. Insert the row with the source columns, and with the override columns when the release was overridden.
- Duplicates are prevented by the unique index. A conflict reports "already in library."
- **Results.** Shows "7 added, 1 failed," with a Retry button for the failures. One failed photo never stops the others.
- **Batch size.** Keep each call to a small batch, or one call per photo from the client, so long batches stay well inside the function time limit.

## Phase 3: fixed spots

### Editor

- **Card per spot.** Each fixed spot shows its current image, with a Replace button that opens the picker.
- **Focal point.**
  - Click on the image to set `focal_x` and `focal_y`.
  - A live preview shows a desktop frame and a phone frame, both using CSS `object-position: {x}% {y}%`.
- **Phone image.** Optional: set one or clear it.
- **Fixed spots can't be emptied.** There's no remove action, only Replace.

### Public reads

- `getFixed(slot)` returns `{ src, alt, width, height, focal: { x, y }, mobile?: { src, alt } }`.
- Pages that switch to it:
  - **Home:** `hero:home`, `hero:home-second` and `card:home-boudoir`. The `BOUDOIR_CARD_KEY` lookup and the version cache-busters go away.
  - **Service banners:** `lib/services.ts`'s `heroImageUrl` and `mobileHeroImageUrl` become data read from the spots. The services config keeps its text content but no longer holds image URLs.
  - **About and search-engine data:** `app/about/page.tsx` and `lib/jsonLd.ts` use `about:portrait`. About gets `export const revalidate = 300`.
- **Applying the focal point.** It becomes `object-position` on the banner and hero images. When `mobile` is set, it feeds the existing `mobileSrc` mechanism; otherwise phones use the main image with the focal point.

### Migration and cleanup

- **Migrating fixed spots.** The same import button also fills the fixed spots:
  - each current fixed image becomes an asset;
  - each current `mobile/...` file becomes an asset, set as that spot's `mobile_asset_id`;
  - focal points default to 50/50.
- **Afterwards, delete:**
  - the hardcoded arrays in `lib/masonryPhotos.ts`, keeping the `MasonryPhoto` type, moved somewhere suitable;
  - `scripts/uploadImage.mjs` and the `image:upload` npm script;
  - the comments in `lib/media.ts` about manual version bumps.
- The README's image section is updated to point to Admin → Library and Admin → Site photos.

## Errors and edge cases

- **Database briefly unavailable:** the pages already render with ISR (`revalidate = 300`), so visitors keep seeing the last good version of each page.
- **Deleting a photo in use:** blocked by `on delete restrict`. The UI disables Delete and names the spots that use it.
- **Fixed spot with no row:** can't happen after migration. If it does, the page renders without the image, the same as an empty grid, and logs a server error.
- **Processing failure:** reported for that photo only, with Retry. No orphaned rows: the object is written before the row, and if the row insert fails, the object is deleted.
- **Gallery deleted after promotion:** the library copy stays. `source_gallery_id` is cleared, and `source_client_name` keeps the name.
- **Two tabs editing the same grid:** whichever save comes last replaces the whole order. Orders are never interleaved.

## Testing

Vitest unit tests in `tests/`:

- **Slot registry:** every slot key is valid, the kinds are correct, and the refresh paths aren't empty.
- **Shuffle and reorder helpers:** shuffle is a permutation, and adding a photo puts it at position 0.
- **Focal point:** converts to CSS correctly, and values are limited to 0–100.
- **`getReleaseStatus`:** covers signed, a voided release, an unsigned release, a release with a different template, and a gallery with no booking.
- **Typed-name match:** ignores capitalization and extra spaces, and rejects partial matches.
- **Processing:**
  - a made-up test image containing GPS data comes out with no GPS data;
  - the longest side is at most 4096;
  - small images are never enlarged;
  - the camera rotation is applied.
- **Migration parity:** each grid's output matches the current arrays in order, count and alt text.

**Owner live check after deploy:**
1. Upload one photo directly and place it in a grid.
2. Promote one photo from a test gallery, both with a signed release and with an override.
3. Set a focal point on one banner and check it on a phone.
4. Remove the test photos.

## Owner setup

1. Run the new SQL: both tables, their indexes, and `set_grid_order`. Claude copies it to the clipboard.
2. Add an R2 lifecycle rule on the private bucket that deletes `library-incoming/` objects after 1 day.
3. Add `R2_PUBLIC_ACCESS_KEY_ID`, `R2_PUBLIC_SECRET_ACCESS_KEY` and `R2_PUBLIC_BUCKET_NAME` to the Vercel project's env vars. Until now only local scripts used them; the server now writes to the public bucket.
4. The plan is built and merged as one piece. Before deploying to production, run `npm run dev` locally (it uses the same database) and click "Import current site photos" in Admin → Site photos. That fills every grid and fixed spot, so production never shows empty spots. It's safe to run more than once.
