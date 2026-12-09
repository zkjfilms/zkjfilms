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
