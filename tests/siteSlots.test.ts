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
