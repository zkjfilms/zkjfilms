// Pure rules for admin gallery uploads — shared by the API routes and the
// browser uploader (content types, size caps, multipart sizes, web addresses).

export const UPLOAD_CONTENT_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".mp4": "video/mp4",
};

export const PREVIEWABLE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp", ".avif"]);

export const MAX_IMAGE_UPLOAD_BYTES = 200 * 1024 * 1024;
export const MAX_VIDEO_UPLOAD_BYTES = 50 * 1024 * 1024 * 1024;

// Files above this go up in parts (S3/R2 single PUT tops out at 5 GB, and
// parts let a big video resume part by part). Every part but the last must
// be the same size.
export const MULTIPART_THRESHOLD = 96 * 1024 * 1024;
export const PART_SIZE = 64 * 1024 * 1024;

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot === -1 ? "" : filename.slice(dot).toLowerCase();
}

export function isVideoFilename(filename: string): boolean {
  return UPLOAD_CONTENT_TYPES[extensionOf(filename)]?.startsWith("video/") ?? false;
}

export type UploadCheck =
  | { ok: true; contentType: string; isVideo: boolean; previewable: boolean }
  | { ok: false; reason: string };

// Whether a file may be uploaded. Filenames become storage keys
// (galleries/<slug>/<filename>), so no slashes, no dotfiles, no control
// characters.
export function checkUpload(filename: string, size: number): UploadCheck {
  if (!filename || filename.length > 200) return { ok: false, reason: "Name is empty or too long." };
  if (filename.startsWith(".")) return { ok: false, reason: "Hidden/system file." };
  if (/[\\/\u0000-\u001f\u007f]/.test(filename)) {
    return { ok: false, reason: "Name contains a slash or control character." };
  }
  const ext = extensionOf(filename);
  const contentType = UPLOAD_CONTENT_TYPES[ext];
  if (!contentType) return { ok: false, reason: "Not a photo or MP4 video." };
  const isVideo = isVideoFilename(filename);
  const max = isVideo ? MAX_VIDEO_UPLOAD_BYTES : MAX_IMAGE_UPLOAD_BYTES;
  if (!Number.isFinite(size) || size <= 0) return { ok: false, reason: "Empty file." };
  if (size > max) return { ok: false, reason: `Larger than ${isVideo ? "50 GB" : "200 MB"}.` };
  return { ok: true, contentType, isVideo, previewable: PREVIEWABLE_EXTENSIONS.has(ext) };
}

export function partCount(size: number): number {
  return Math.ceil(size / PART_SIZE);
}

// "Jane Doe Portraits!" -> "jane-doe-portraits"
export function slugify(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
}
