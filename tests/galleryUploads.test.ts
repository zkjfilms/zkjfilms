import { describe, expect, it } from "vitest";
import { checkUpload, partCount, PART_SIZE, slugify, SLUG_PATTERN } from "@/lib/galleryUploads";

describe("checkUpload", () => {
  it("accepts photos and MP4 videos with the right content type", () => {
    expect(checkUpload("IMG_0001.JPG", 12_000_000)).toEqual({
      ok: true,
      contentType: "image/jpeg",
      isVideo: false,
      previewable: true,
    });
    expect(checkUpload("film.mp4", 3e9)).toMatchObject({ ok: true, isVideo: true, previewable: false });
    expect(checkUpload("loop.gif", 1000)).toMatchObject({ ok: true, previewable: false });
  });

  it("rejects unsafe names, unknown types and oversized files", () => {
    expect(checkUpload(".DS_Store", 10).ok).toBe(false);
    expect(checkUpload("../evil.jpg", 10).ok).toBe(false);
    expect(checkUpload("a/b.jpg", 10).ok).toBe(false);
    expect(checkUpload("raw.CR3", 10).ok).toBe(false);
    expect(checkUpload("empty.jpg", 0).ok).toBe(false);
    expect(checkUpload("huge.jpg", 201 * 1024 * 1024).ok).toBe(false);
    expect(checkUpload("huge.mp4", 51 * 1024 ** 3).ok).toBe(false);
  });
});

describe("partCount", () => {
  it("splits large files into equal parts plus a remainder", () => {
    expect(partCount(PART_SIZE)).toBe(1);
    expect(partCount(PART_SIZE * 3 + 1)).toBe(4);
  });
});

describe("slugify", () => {
  it("makes a valid web address from a title", () => {
    expect(slugify("Jane Doe — Creative Portraits")).toBe("jane-doe-creative-portraits");
    expect(slugify("  Zoë's Boudoir!! ")).toBe("zoe-s-boudoir");
    expect(SLUG_PATTERN.test(slugify("Jane Doe — Creative Portraits"))).toBe(true);
  });
});
