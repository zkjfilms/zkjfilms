// Server-side R2 operations for managing client galleries from the admin:
// upload URLs, previews, photo removal, the full-gallery zip and deletion.
// Same storage layout as scripts/gallery.mjs:
//   galleries/<slug>/<filename>                       originals
//   gallery-previews/<slug>/{thumb,large}/<file>.webp  grid + lightbox
//   gallery-zips/<slug>/<fingerprint>.zip              "Download all"

import { Readable } from "node:stream";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  PutObjectCommand,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { downloadZip } from "client-zip";
import sharp from "sharp";
import { requireEnv } from "@/lib/env";
import { galleryFingerprint, galleryPrefixes, galleryPreviewKeys, getR2Client, listAllObjects } from "@/lib/r2";
import { PART_SIZE, MULTIPART_THRESHOLD, partCount } from "@/lib/galleryUploads";

// Upload links outlive a slow multi-GB upload.
const UPLOAD_URL_EXPIRY_SECONDS = 12 * 60 * 60;

const PREVIEW_SIZES = {
  thumb: { width: 800, quality: 72 },
  large: { width: 2400, quality: 82 },
} as const;

function bucket(): string {
  return requireEnv("R2_BUCKET_NAME");
}

export function originalKey(slug: string, filename: string): string {
  return `${galleryPrefixes(slug).originals}${filename}`;
}

// True if any original or preview is still stored under this address —
// e.g. left by `gallery:delete --keep-photos` or a delete that failed
// partway. A new gallery must not inherit someone else's photos.
export async function hasStoredFiles(slug: string): Promise<boolean> {
  const client = getR2Client();
  const [originals, previews] = await Promise.all([
    listAllObjects(client, galleryPrefixes(slug).originals),
    listAllObjects(client, galleryPrefixes(slug).previews),
  ]);
  return originals.length > 0 || previews.length > 0;
}

export type OriginalFile = { filename: string; size: number };

export async function listOriginals(slug: string): Promise<OriginalFile[]> {
  const prefix = galleryPrefixes(slug).originals;
  const objects = await listAllObjects(getR2Client(), prefix);
  return objects.map((o) => ({ filename: o.Key.slice(prefix.length), size: o.Size }));
}

export type UploadTarget =
  | { kind: "single"; url: string }
  | { kind: "multipart"; uploadId: string; partSize: number; partUrls: string[] };

export async function createUploadTarget(
  slug: string,
  filename: string,
  contentType: string,
  size: number,
): Promise<UploadTarget> {
  const client = getR2Client();
  const Key = originalKey(slug, filename);
  if (size <= MULTIPART_THRESHOLD) {
    const url = await getSignedUrl(
      client,
      new PutObjectCommand({ Bucket: bucket(), Key, ContentType: contentType }),
      { expiresIn: UPLOAD_URL_EXPIRY_SECONDS },
    );
    return { kind: "single", url };
  }
  const { UploadId } = await client.send(
    new CreateMultipartUploadCommand({ Bucket: bucket(), Key, ContentType: contentType }),
  );
  if (!UploadId) throw new Error("R2 did not return an upload id.");
  const partUrls = await Promise.all(
    Array.from({ length: partCount(size) }, (_, i) =>
      getSignedUrl(
        client,
        new UploadPartCommand({ Bucket: bucket(), Key, UploadId, PartNumber: i + 1 }),
        { expiresIn: UPLOAD_URL_EXPIRY_SECONDS },
      ),
    ),
  );
  return { kind: "multipart", uploadId: UploadId, partSize: PART_SIZE, partUrls };
}

export async function completeMultipartUpload(
  slug: string,
  filename: string,
  uploadId: string,
  parts: { partNumber: number; etag: string }[],
): Promise<void> {
  await getR2Client().send(
    new CompleteMultipartUploadCommand({
      Bucket: bucket(),
      Key: originalKey(slug, filename),
      UploadId: uploadId,
      MultipartUpload: {
        Parts: [...parts]
          .sort((a, b) => a.partNumber - b.partNumber)
          .map((p) => ({ PartNumber: p.partNumber, ETag: p.etag })),
      },
    }),
  );
}

export async function abortMultipartUpload(slug: string, filename: string, uploadId: string) {
  await getR2Client().send(
    new AbortMultipartUploadCommand({
      Bucket: bucket(),
      Key: originalKey(slug, filename),
      UploadId: uploadId,
    }),
  );
}

// Reads the uploaded original from R2 and writes the two WebP previews.
export async function generatePreviews(slug: string, filename: string): Promise<void> {
  const client = getR2Client();
  const res = await client.send(
    new GetObjectCommand({ Bucket: bucket(), Key: originalKey(slug, filename) }),
  );
  if (!res.Body) throw new Error("Original not found.");
  const input = Buffer.from(await res.Body.transformToByteArray());
  const keys = galleryPreviewKeys(slug, filename);
  for (const [size, { width, quality }] of Object.entries(PREVIEW_SIZES)) {
    const body = await sharp(input)
      .rotate() // apply EXIF orientation before metadata is stripped
      .resize({ width, height: width, fit: "inside", withoutEnlargement: true })
      .webp({ quality })
      .toBuffer();
    await client.send(
      new PutObjectCommand({
        Bucket: bucket(),
        Key: keys[size as keyof typeof PREVIEW_SIZES],
        Body: body,
        ContentType: "image/webp",
      }),
    );
  }
}

async function deleteKeys(keys: string[]): Promise<void> {
  const client = getR2Client();
  for (let i = 0; i < keys.length; i += 1000) {
    const batch = keys.slice(i, i + 1000);
    if (batch.length === 0) continue;
    const res = await client.send(
      new DeleteObjectsCommand({
        Bucket: bucket(),
        Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true },
      }),
    );
    // Quiet mode reports per-file failures here instead of throwing.
    if (res.Errors && res.Errors.length > 0) {
      throw new Error(
        `Storage couldn't delete ${res.Errors.length} file(s), e.g. ${res.Errors[0].Key}: ${res.Errors[0].Message}`,
      );
    }
  }
}

// Removes individual photos (originals + previews). The full-gallery zip
// no longer matches, so it goes too.
export async function removePhotos(slug: string, filenames: string[]): Promise<void> {
  const keys = filenames.flatMap((f) => {
    const p = galleryPreviewKeys(slug, f);
    return [originalKey(slug, f), p.thumb, p.large];
  });
  const zips = await listAllObjects(getR2Client(), galleryPrefixes(slug).zips);
  await deleteKeys([...keys, ...zips.map((z) => z.Key)]);
}

// Every stored file for a gallery. Returns how many originals there were.
export async function deleteAllGalleryFiles(slug: string): Promise<number> {
  const client = getR2Client();
  const [originals, previews, zips] = await Promise.all([
    listAllObjects(client, galleryPrefixes(slug).originals),
    listAllObjects(client, galleryPrefixes(slug).previews),
    listAllObjects(client, galleryPrefixes(slug).zips),
  ]);
  await deleteKeys([...originals, ...previews, ...zips].map((o) => o.Key));
  return originals.length;
}

export type ZipStatus = { upToDate: boolean; fileCount: number; totalBytes: number };

async function zipState(slug: string) {
  const client = getR2Client();
  const prefix = galleryPrefixes(slug).originals;
  const [originals, zips] = await Promise.all([
    listAllObjects(client, prefix),
    listAllObjects(client, galleryPrefixes(slug).zips),
  ]);
  const files = originals.map((o) => ({
    filename: o.Key.slice(prefix.length),
    key: o.Key,
    etag: o.ETag,
    size: o.Size,
  }));
  const zipKey = `${galleryPrefixes(slug).zips}${galleryFingerprint(files)}.zip`;
  return { files, zips, zipKey };
}

export async function getZipStatus(slug: string): Promise<ZipStatus> {
  const { files, zips, zipKey } = await zipState(slug);
  return {
    upToDate: files.length === 0 || zips.some((z) => z.Key === zipKey),
    fileCount: files.length,
    totalBytes: files.reduce((sum, f) => sum + f.size, 0),
  };
}

// Streams every original into one zip and uploads it in parts — nothing is
// held whole in memory. Same output as `gallery:zip`.
export async function buildGalleryZip(slug: string): Promise<"built" | "up-to-date" | "empty"> {
  const { files, zips, zipKey } = await zipState(slug);
  if (files.length === 0) return "empty";
  if (zips.some((z) => z.Key === zipKey)) return "up-to-date";

  const client = getR2Client();
  async function* entries() {
    for (const file of files) {
      const res = await client.send(new GetObjectCommand({ Bucket: bucket(), Key: file.key }));
      if (!res.Body) throw new Error(`Missing ${file.filename}`);
      yield {
        name: file.filename,
        input: res.Body.transformToWebStream(),
        lastModified: res.LastModified,
        size: file.size,
      };
    }
  }
  const zipBody = downloadZip(entries()).body;
  if (!zipBody) throw new Error("Zip stream unavailable.");
  await new Upload({
    client,
    params: {
      Bucket: bucket(),
      Key: zipKey,
      Body: Readable.fromWeb(zipBody as Parameters<typeof Readable.fromWeb>[0]),
      ContentType: "application/zip",
    },
    partSize: 64 * 1024 * 1024,
    queueSize: 4,
  }).done();

  const stale = zips.map((z) => z.Key).filter((k) => k !== zipKey);
  if (stale.length > 0) await deleteKeys(stale);
  return "built";
}
