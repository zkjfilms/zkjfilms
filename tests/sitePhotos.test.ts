import { describe, expect, it } from "vitest";
import { cardImage, toFixedPhoto, toMasonryPhotos } from "@/lib/sitePhotos";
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
