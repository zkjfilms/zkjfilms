import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { LIBRARY_MAX_EDGE, processForLibrary } from "@/lib/mediaProcessing";
import { isIncomingKey, isLibraryKey, newIncomingKey, newLibraryKey } from "@/lib/mediaStorage";

function solid(width: number, height: number) {
  return sharp({ create: { width, height, channels: 3, background: "#808080" } });
}

describe("processForLibrary", () => {
  it("strips EXIF from the output (synthetic image — never real photos)", async () => {
    // sharp 0.35's withExif does not write the IFD3 (GPS) block, so GPS
    // stripping cannot be exercised directly here; IFD0 stands in for "EXIF present".
    const input = await solid(300, 200)
      .withExif({ IFD0: { Artist: "Test Artist" } })
      .jpeg()
      .toBuffer();
    expect((await sharp(input).metadata()).exif).toBeDefined();
    const out = await processForLibrary(input);
    const meta = await sharp(out.body).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.format).toBe("jpeg");
  });

  it("caps the long edge at 4096", async () => {
    const out = await processForLibrary(await solid(5000, 2500).png().toBuffer());
    expect(LIBRARY_MAX_EDGE).toBe(4096);
    expect(out.width).toBe(4096);
    expect(out.height).toBe(2048);
  });

  it("never enlarges small images", async () => {
    const out = await processForLibrary(await solid(200, 100).jpeg().toBuffer());
    expect([out.width, out.height]).toEqual([200, 100]);
  });

  it("applies the camera rotation before dropping it", async () => {
    const rotated = await solid(200, 100).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const out = await processForLibrary(rotated);
    expect([out.width, out.height]).toEqual([100, 200]);
    expect((await sharp(out.body).metadata()).orientation).toBeUndefined();
  });
});

describe("library keys", () => {
  it("library keys are library/<uuid>.jpg", () => {
    const key = newLibraryKey();
    expect(key).toMatch(/^library\/[0-9a-f-]{36}\.jpg$/);
    expect(isLibraryKey(key)).toBe(true);
    expect(isLibraryKey("hero.jpg")).toBe(false);
  });
  it("incoming keys are library-incoming/<uuid>/<filename>", () => {
    const key = newIncomingKey("IMG 1.jpg");
    expect(key).toMatch(/^library-incoming\/[0-9a-f-]{36}\/IMG 1\.jpg$/);
    expect(isIncomingKey(key)).toBe(true);
    expect(isIncomingKey("galleries/x/IMG.jpg")).toBe(false);
    expect(isIncomingKey("library-incoming/../galleries/x.jpg")).toBe(false);
  });
});
