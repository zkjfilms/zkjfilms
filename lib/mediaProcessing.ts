// One pipeline for every photo entering the site media library (direct
// upload or promotion from a client gallery). sharp drops all metadata by
// default; withIccProfile keeps only the colour profile, so GPS, camera
// serials and the like never reach the public bucket. 4096 keeps the
// full-bleed home heroes sharp (they request a 3840w variant).
import sharp from "sharp";

export const LIBRARY_MAX_EDGE = 4096;
export const LIBRARY_JPEG_QUALITY = 85;

export async function processForLibrary(
  input: Buffer,
): Promise<{ body: Buffer; width: number; height: number }> {
  const { data, info } = await sharp(input)
    .rotate()
    .resize({ width: LIBRARY_MAX_EDGE, height: LIBRARY_MAX_EDGE, fit: "inside", withoutEnlargement: true })
    .withIccProfile("srgb")
    .jpeg({ quality: LIBRARY_JPEG_QUALITY, mozjpeg: true })
    .toBuffer({ resolveWithObject: true });
  return { body: data, width: info.width, height: info.height };
}
