// Pure rules and types for the site media library (spec:
// docs/superpowers/specs/2026-12-09-media-library-design.md). Safe to import
// from client components — no server-only imports here.
import { MULTIPART_THRESHOLD, PREVIEWABLE_EXTENSIONS, checkUpload, extensionOf } from "@/lib/galleryUploads";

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
  const target = Math.max(0, Math.min(items.length - 1, to));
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

export function checkLibraryUpload(
  filename: string,
  size: number,
): { ok: true; contentType: string } | { ok: false; reason: string } {
  if (filename.includes("..")) return { ok: false, reason: "File names can't contain \"..\" — rename the file and try again." };
  const check = checkUpload(filename, size);
  if (!check.ok) return check;
  if (!PREVIEWABLE_EXTENSIONS.has(extensionOf(filename))) {
    return { ok: false, reason: "Library takes JPG, PNG, WebP or AVIF photos." };
  }
  if (size > MULTIPART_THRESHOLD) return { ok: false, reason: "Larger than 96 MB." };
  return { ok: true, contentType: check.contentType };
}
