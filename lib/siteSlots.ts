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
