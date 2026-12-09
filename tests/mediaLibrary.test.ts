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
  it("rejects filenames containing ..", () => {
    const r = checkLibraryUpload("my..photo.jpg", 10);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/\.\./);
  });
});
