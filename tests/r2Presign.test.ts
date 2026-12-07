import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PutObjectCommand, UploadPartCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { contentDisposition, getR2Client } from "@/lib/r2";

// Offline: presigning never contacts R2, so dummy credentials are fine.
const saved = { ...process.env };
beforeAll(() => {
  process.env.R2_ENDPOINT = "https://example.r2.cloudflarestorage.com";
  process.env.R2_ACCESS_KEY_ID = "test";
  process.env.R2_SECRET_ACCESS_KEY = "test";
});
afterAll(() => {
  process.env = saved;
});

describe("presigned upload URLs", () => {
  it("don't sign in an empty-body checksum R2 would reject", async () => {
    const client = getR2Client();
    const put = await getSignedUrl(
      client,
      new PutObjectCommand({ Bucket: "b", Key: "galleries/x/a.jpg", ContentType: "image/jpeg" }),
      { expiresIn: 60 },
    );
    const part = await getSignedUrl(
      client,
      new UploadPartCommand({ Bucket: "b", Key: "galleries/x/v.mp4", UploadId: "u", PartNumber: 1 }),
      { expiresIn: 60 },
    );
    for (const url of [put, part]) {
      expect(url).not.toMatch(/x-amz-checksum/i);
      expect(url).not.toMatch(/x-amz-sdk-checksum-algorithm/i);
    }
  });
});

describe("contentDisposition", () => {
  it("keeps quotes and non-ASCII names safe", () => {
    expect(contentDisposition("a.jpg")).toBe(`attachment; filename="a.jpg"; filename*=UTF-8''a.jpg`);
    const tricky = contentDisposition('Screen Shot 9.41 AM "x".png');
    expect(tricky).toContain('filename="Screen Shot 9.41_AM _x_.png"');
    expect(tricky).toContain("filename*=UTF-8''Screen%20Shot%209.41%E2%80%AFAM%20%22x%22.png");
  });
});
