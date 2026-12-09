import { describe, expect, it } from "vitest";
import {
  BOUDOIR_MASONRY_PHOTOS, CREATIVE_PORTRAITS_MASONRY_PHOTOS, HEADSHOTS_MASONRY_PHOTOS, MUSIC_MASONRY_PHOTOS,
} from "@/lib/sitePhotosSeed";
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
