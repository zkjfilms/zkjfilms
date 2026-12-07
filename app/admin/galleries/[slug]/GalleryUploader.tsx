"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { useRouter } from "next/navigation";
import { checkUpload } from "@/lib/galleryUploads";

type ItemStatus = "queued" | "uploading" | "previews" | "done" | "skipped" | "failed";

type Item = {
  id: number;
  file: File;
  status: ItemStatus;
  progress: number; // 0..1
  note: string;
};

type Target =
  | { kind: "single"; url: string }
  | { kind: "multipart"; uploadId: string; partSize: number; partUrls: string[] };

const CONCURRENCY = 3;
// Above this the zip may not finish inside the server's 5-minute limit,
// so it's left for the owner to start once the last batch is in.
const AUTO_ZIP_MAX_BYTES = 4 * 1024 ** 3;

function formatSize(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${(bytes / 1e6).toFixed(1)} MB`;
}

// PUT a blob to a signed URL with progress. Resolves with the ETag header
// (needed to finish a multipart upload; R2's CORS rule must expose it).
function putWithProgress(
  url: string,
  body: Blob,
  contentType: string | null,
  onProgress: (loaded: number) => void,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    if (contentType) xhr.setRequestHeader("Content-Type", contentType);
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.getResponseHeader("ETag") ?? "");
      else reject(new Error(`Storage refused the upload (${xhr.status}).`));
    };
    xhr.onerror = () =>
      reject(new Error("Upload blocked — check your connection (or the R2 CORS rule)."));
    xhr.send(body);
  });
}

async function api<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? "Something went wrong.");
  return data;
}

export default function GalleryUploader({ slug }: { slug: string }) {
  const router = useRouter();
  const [items, setItems] = useState<Item[]>([]);
  const [dragging, setDragging] = useState(false);
  const [running, setRunning] = useState(false);
  const [zipNote, setZipNote] = useState("");
  const nextId = useRef(1);
  // Set synchronously so a second drop can't start a parallel queue while
  // the first is still checking what's already uploaded.
  const busyRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // The upload workers read the latest list from here; every change goes
  // through updateItems so the ref and the rendered state never drift.
  const itemsRef = useRef<Item[]>([]);

  function updateItems(fn: (list: Item[]) => Item[]) {
    itemsRef.current = fn(itemsRef.current);
    setItems(itemsRef.current);
  }

  // Leaving mid-upload loses the rest of the batch — warn first.
  useEffect(() => {
    if (!running) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running]);

  function patch(id: number, update: Partial<Item>) {
    updateItems((list) => list.map((it) => (it.id === id ? { ...it, ...update } : it)));
  }

  async function uploadOne(item: Item): Promise<boolean> {
    const { file } = item;
    patch(item.id, { status: "uploading", progress: 0, note: "" });
    let multipart: { uploadId: string } | null = null;
    try {
      const { target, contentType, previewable } = await api<{
        target: Target;
        contentType: string;
        previewable: boolean;
      }>(`/api/admin/galleries/${slug}/uploads`, { filename: file.name, size: file.size });

      if (target.kind === "single") {
        await putWithProgress(target.url, file, contentType, (loaded) =>
          patch(item.id, { progress: loaded / file.size }),
        );
      } else {
        multipart = { uploadId: target.uploadId };
        const parts: { partNumber: number; etag: string }[] = [];
        let done = 0;
        for (let i = 0; i < target.partUrls.length; i++) {
          const start = i * target.partSize;
          const chunk = file.slice(start, Math.min(start + target.partSize, file.size));
          let etag = "";
          // A dropped connection mid-video shouldn't sink the whole file.
          for (let attempt = 1; ; attempt++) {
            try {
              etag = await putWithProgress(target.partUrls[i], chunk, null, (loaded) =>
                patch(item.id, { progress: (done + loaded) / file.size }),
              );
              break;
            } catch (err) {
              if (attempt >= 3) throw err;
              await new Promise((r) => setTimeout(r, 2000 * attempt));
            }
          }
          if (!etag) throw new Error("Storage didn't return a part receipt — check the R2 CORS rule exposes ETag.");
          done += chunk.size;
          parts.push({ partNumber: i + 1, etag });
        }
        await api(`/api/admin/galleries/${slug}/uploads/complete`, {
          filename: file.name,
          uploadId: target.uploadId,
          parts,
        });
        multipart = null;
      }

      if (previewable) {
        patch(item.id, { status: "previews", progress: 1 });
        try {
          await api(`/api/admin/galleries/${slug}/previews`, { filename: file.name });
        } catch {
          patch(item.id, { status: "done", progress: 1, note: "Uploaded — preview will use the original" });
          return true;
        }
      }
      patch(item.id, { status: "done", progress: 1 });
      return true;
    } catch (err) {
      if (multipart) {
        api(`/api/admin/galleries/${slug}/uploads/complete`, {
          filename: file.name,
          uploadId: multipart.uploadId,
          abort: true,
        }).catch(() => {});
      }
      patch(item.id, {
        status: "failed",
        note: err instanceof Error ? err.message : "Upload failed.",
      });
      return false;
    }
  }

  async function runQueue(ids: number[]) {
    busyRef.current = true;
    setRunning(true);
    setZipNote("");
    let uploaded = 0;
    const queue = [...ids];
    async function worker() {
      while (queue.length > 0) {
        const id = queue.shift()!;
        const item = itemsRef.current.find((it) => it.id === id);
        if (!item) continue;
        if (await uploadOne(item)) uploaded += 1;
      }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));

    if (uploaded > 0) {
      router.refresh();
      let status: { upToDate: boolean; totalBytes: number } | null = null;
      try {
        status = await api(`/api/admin/galleries/${slug}/zip`);
      } catch {
        status = null;
      }
      if (status && !status.upToDate && status.totalBytes > AUTO_ZIP_MAX_BYTES) {
        setZipNote(
          "This gallery is large, so the “Download all” zip wasn’t rebuilt automatically — use “Build zip” below when you’re done uploading (clients can still download everything meanwhile).",
        );
        busyRef.current = false;
        setRunning(false);
        return;
      }
      setZipNote("Building the “Download all” zip…");
      try {
        const { result } = await api<{ result: string }>(`/api/admin/galleries/${slug}/zip`, {});
        setZipNote(result === "built" || result === "up-to-date" ? "“Download all” zip is ready." : "");
      } catch {
        setZipNote(
          "Couldn’t build the zip (gallery may be too large) — “Download all” will zip in the client’s browser instead. You can retry below.",
        );
      }
      router.refresh();
    }
    busyRef.current = false;
    setRunning(false);
  }

  async function addFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    // One queue at a time: adding is disabled mid-batch.
    if (files.length === 0 || busyRef.current) return;
    busyRef.current = true;
    setRunning(true);
    let existing = new Map<string, number>();
    try {
      const { files: stored } = await api<{ files: { filename: string; size: number }[] }>(
        `/api/admin/galleries/${slug}/uploads`,
      );
      existing = new Map(stored.map((f) => [f.filename, f.size]));
    } catch {
      // Can't check — upload everything; same names just get replaced.
    }
    const queuedNames = new Set(
      itemsRef.current
        .filter((it) => it.status === "queued" || it.status === "uploading" || it.status === "previews")
        .map((it) => it.file.name),
    );
    const fresh: Item[] = files.map((file) => {
      const id = nextId.current++;
      const check = checkUpload(file.name, file.size);
      if (!check.ok) return { id, file, status: "skipped", progress: 0, note: check.reason };
      if (existing.get(file.name) === file.size) {
        return { id, file, status: "skipped", progress: 1, note: "Already uploaded" };
      }
      if (queuedNames.has(file.name)) {
        return { id, file, status: "skipped", progress: 0, note: "Already in this batch" };
      }
      queuedNames.add(file.name);
      const note = existing.has(file.name) ? "Replaces the existing file" : "";
      return { id, file, status: "queued", progress: 0, note };
    });
    updateItems((list) => [...list, ...fresh]);
    const toRun = fresh.filter((it) => it.status === "queued").map((it) => it.id);
    if (toRun.length > 0) await runQueue(toRun);
    else {
      busyRef.current = false;
      setRunning(false);
    }
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    if (!running) addFiles(e.dataTransfer.files);
  }

  const counts = {
    done: items.filter((i) => i.status === "done").length,
    failed: items.filter((i) => i.status === "failed").length,
    active: items.filter((i) => ["queued", "uploading", "previews"].includes(i.status)).length,
  };
  const totalBytes = items
    .filter((i) => i.status !== "skipped")
    .reduce((sum, i) => sum + i.file.size, 0);
  const sentBytes = items
    .filter((i) => i.status !== "skipped")
    .reduce((sum, i) => sum + i.file.size * i.progress, 0);

  return (
    <section className="border border-border bg-background p-5 sm:p-6">
      <p className="text-xs uppercase tracking-[0.2em] text-muted">Upload photos &amp; videos</p>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!running) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`mt-4 flex flex-col items-center justify-center gap-3 border-2 border-dashed px-6 py-10 text-center transition-colors ${
          dragging ? "border-accent bg-accent/10" : "border-border"
        }`}
      >
        <p className="text-sm text-foreground">
          {running ? "Uploading — keep this tab open." : "Drag photos or MP4 videos here"}
        </p>
        <button
          type="button"
          disabled={running}
          onClick={() => inputRef.current?.click()}
          className="border border-foreground px-5 py-2 text-xs uppercase tracking-[0.2em] text-foreground transition-colors hover:bg-foreground hover:text-background disabled:opacity-50"
        >
          Choose files
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,image/avif,image/gif,video/mp4"
          className="hidden"
          onChange={(e) => {
            if (e.target.files) addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <p className="text-xs text-muted">
          JPG, PNG, WebP, AVIF, GIF up to 200 MB · MP4 up to 50 GB. Files already uploaded are skipped.
        </p>
      </div>

      {items.length > 0 && (
        <div className="mt-5">
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
            <p className="text-foreground">
              {counts.done} uploaded
              {counts.active > 0 && ` · ${counts.active} to go`}
              {counts.failed > 0 && <span className="text-red-700"> · {counts.failed} failed</span>}
              {totalBytes > 0 && (
                <span className="text-muted">
                  {" "}
                  · {formatSize(sentBytes)} of {formatSize(totalBytes)}
                </span>
              )}
            </p>
            <div className="flex gap-4">
              {counts.failed > 0 && !running && (
                <button
                  type="button"
                  onClick={() => {
                    const ids = items.filter((i) => i.status === "failed").map((i) => i.id);
                    ids.forEach((id) => patch(id, { status: "queued", note: "", progress: 0 }));
                    if (!busyRef.current) runQueue(ids);
                  }}
                  className="text-xs uppercase tracking-[0.15em] text-accent underline underline-offset-4"
                >
                  Retry failed
                </button>
              )}
              {!running && (
                <button
                  type="button"
                  onClick={() => updateItems(() => [])}
                  className="text-xs uppercase tracking-[0.15em] text-muted underline underline-offset-4 hover:text-foreground"
                >
                  Clear list
                </button>
              )}
            </div>
          </div>
          {totalBytes > 0 && (
            <div className="mt-2 h-1 w-full bg-border" aria-hidden>
              <div className="h-1 bg-accent transition-all" style={{ width: `${(sentBytes / totalBytes) * 100}%` }} />
            </div>
          )}
          <ul className="mt-4 max-h-80 divide-y divide-border overflow-y-auto border-y border-border text-sm">
            {items.map((item) => (
              <li key={item.id} className="flex items-center justify-between gap-3 py-2">
                <span className="min-w-0 truncate text-foreground">
                  {item.file.name}
                  <span className="ml-2 text-xs text-muted">{formatSize(item.file.size)}</span>
                </span>
                <span
                  className={`shrink-0 text-xs ${
                    item.status === "failed" ? "text-red-700" : item.status === "done" ? "text-accent" : "text-muted"
                  }`}
                >
                  {item.status === "uploading"
                    ? `${Math.floor(item.progress * 100)}%`
                    : item.status === "previews"
                      ? "Making previews…"
                      : item.status === "queued"
                        ? "Waiting"
                        : item.status === "done"
                          ? item.note || "Done"
                          : item.note || item.status}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {zipNote && <p className="mt-4 text-sm text-muted">{zipNote}</p>}
    </section>
  );
}
