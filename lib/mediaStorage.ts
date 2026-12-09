// R2 objects for the site media library. Processed photos live in the
// PUBLIC bucket (zkjfilms-public, see lib/media.ts) under library/; raw
// direct uploads wait in the PRIVATE gallery bucket under library-incoming/
// until processed (an R2 lifecycle rule deletes leftovers after a day).
import { randomUUID } from "node:crypto";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { requireEnv } from "@/lib/env";
import { getR2Client } from "@/lib/r2";

const INCOMING_URL_EXPIRY_SECONDS = 60 * 60;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const LIBRARY_KEY = new RegExp(`^library/${UUID}\\.jpg$`);
const INCOMING_KEY = new RegExp(`^library-incoming/${UUID}/[^/\\\\\\u0000-\\u001f]+$`);

function getPublicR2Client(): S3Client {
  return new S3Client({
    region: "auto",
    endpoint: requireEnv("R2_ENDPOINT"),
    credentials: {
      accessKeyId: requireEnv("R2_PUBLIC_ACCESS_KEY_ID"),
      secretAccessKey: requireEnv("R2_PUBLIC_SECRET_ACCESS_KEY"),
    },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
}

function publicBucket(): string {
  return requireEnv("R2_PUBLIC_BUCKET_NAME");
}

function privateBucket(): string {
  return requireEnv("R2_BUCKET_NAME");
}

export function newLibraryKey(): string {
  return `library/${randomUUID()}.jpg`;
}

export function isLibraryKey(key: string): boolean {
  return LIBRARY_KEY.test(key);
}

export function newIncomingKey(filename: string): string {
  return `library-incoming/${randomUUID()}/${filename}`;
}

export function isIncomingKey(key: string): boolean {
  return INCOMING_KEY.test(key) && !key.includes("..");
}

export async function putLibraryObject(key: string, body: Buffer): Promise<void> {
  await getPublicR2Client().send(
    new PutObjectCommand({
      Bucket: publicBucket(),
      Key: key,
      Body: body,
      ContentType: "image/jpeg",
      CacheControl: "public, max-age=31536000, immutable",
    }),
  );
}

export async function deleteLibraryObject(key: string): Promise<void> {
  await getPublicR2Client().send(new DeleteObjectCommand({ Bucket: publicBucket(), Key: key }));
}

export async function createIncomingUploadUrl(key: string, contentType: string): Promise<string> {
  return getSignedUrl(
    getR2Client(),
    new PutObjectCommand({ Bucket: privateBucket(), Key: key, ContentType: contentType }),
    { expiresIn: INCOMING_URL_EXPIRY_SECONDS },
  );
}

export async function readPrivateObject(key: string): Promise<Buffer> {
  const res = await getR2Client().send(new GetObjectCommand({ Bucket: privateBucket(), Key: key }));
  if (!res.Body) throw new Error(`Object not found: ${key}`);
  return Buffer.from(await res.Body.transformToByteArray());
}

export async function deletePrivateObject(key: string): Promise<void> {
  await getR2Client().send(new DeleteObjectCommand({ Bucket: privateBucket(), Key: key }));
}
