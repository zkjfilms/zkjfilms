import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROUTES, type RouteKey } from "@/content/pages";
import { buildPageMetadata, DEFAULT_OG_IMAGE, fullTitle, pageMetadata, SITE_URL } from "@/lib/seo";
import { bannerOgImage } from "@/lib/services";

const entries = Object.entries(ROUTES) as [RouteKey, (typeof ROUTES)[RouteKey]][];

describe("ROUTES", () => {
  it.each(entries)("%s title fits in 60 chars with the site suffix", (key) => {
    expect(fullTitle(key).length).toBeLessThanOrEqual(60);
  });
  it.each(entries)("%s non-home title is ≤ 42 chars", (_key, r) => {
    if (!r.absoluteTitle) expect(r.title.length).toBeLessThanOrEqual(42);
  });
  it.each(entries)("%s description is 50–155 chars", (_k, r) => {
    expect(r.description.length).toBeGreaterThanOrEqual(50);
    expect(r.description.length).toBeLessThanOrEqual(155);
  });
  it("paths are unique and each has a page file", () => {
    const paths = entries.map(([, r]) => r.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const p of paths) {
      const file = path.resolve(__dirname, "../app", `.${p}`, "page.tsx");
      expect(existsSync(file), file).toBe(true);
    }
  });
});

describe("metadata", () => {
  it("home uses an absolute title and canonical root", () => {
    const m = pageMetadata("home");
    expect(m.title).toEqual({ absolute: ROUTES.home.title });
    expect(m.alternates?.canonical).toBe(`${SITE_URL}/`);
  });
  it("non-home pages get canonical + OG url and the full title in OG", () => {
    const m = pageMetadata("headshots");
    expect(m.alternates?.canonical).toBe(`${SITE_URL}/headshots`);
    expect((m.openGraph as { url: string }).url).toBe(`${SITE_URL}/headshots`);
    expect((m.openGraph as { title: string }).title).toBe(fullTitle("headshots"));
  });
  it("an explicit image overrides the default OG image", () => {
    const img = { url: "https://img.example/a.jpg", width: 10, height: 10, alt: "A test image" };
    const m = buildPageMetadata({ title: "T", description: "D", path: "/x", image: img });
    expect((m.openGraph as { images: unknown[] }).images[0]).toEqual(img);
    expect((m.twitter as { images: string[] }).images[0]).toBe(img.url);
  });
});

describe("OG images", () => {
  it("boudoir uses the default brand image", () => {
    const m = pageMetadata("boudoir");
    expect((m.openGraph as { images: unknown[] }).images[0]).toEqual(DEFAULT_OG_IMAGE);
  });
  it("service pages use a resized optimizer URL with true dimensions", () => {
    const img = bannerOgImage({
      key: "headshots/lucas.jpg", src: "https://img.example/headshots/lucas.jpg", alt: "alt", width: 6048, height: 4024,
      focal: { x: 50, y: 50 }, objectPosition: "50% 50%", mobile: null,
    });
    expect(img.url.startsWith(`${SITE_URL}/_next/image?url=`)).toBe(true);
    expect(img.url).toContain("w=1200");
    expect(img.width).toBe(1200);
    expect(img.height).toBe(798);
  });
  it("an empty banner falls back to the default brand image", () => {
    expect(bannerOgImage(null)).toEqual(DEFAULT_OG_IMAGE);
  });
});
