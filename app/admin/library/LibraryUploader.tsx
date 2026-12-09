"use client";

import { useRef, useState } from "react";
import { adminApi, putWithProgress } from "@/lib/browserUpload";
import { CATEGORY_LABELS, MEDIA_CATEGORIES, checkLibraryUpload, type MediaAsset, type MediaCategory } from "@/lib/mediaLibrary";

type Row = { id: number; name: string; status: "waiting" | "uploading" | "processing" | "done" | "failed"; note: string };

const CONCURRENCY = 2;

export default function LibraryUploader({ onAdded }: { onAdded: (asset: MediaAsset) => void }) {
  const [category, setCategory] = useState<MediaCategory>("general");
  const [rows, setRows] = useState<Row[]>([]);
  const [running, setRunning] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const nextId = useRef(1);

  const patch = (id: number, update: Partial<Row>) =>
    setRows((list) => list.map((r) => (r.id === id ? { ...r, ...update } : r)));

  async function uploadOne(id: number, file: File) {
    try {
      patch(id, { status: "uploading", note: "" });
      const { url, key, contentType } = await adminApi<{ url: string; key: string; contentType: string }>(
        "/api/admin/library/uploads",
        { filename: file.name, size: file.size },
      );
      await putWithProgress(url, file, contentType, (loaded) =>
        patch(id, { note: `${Math.floor((loaded / file.size) * 100)}%` }),
      );
      patch(id, { status: "processing", note: "" });
      const { asset } = await adminApi<{ asset: MediaAsset }>("/api/admin/library/assets", { incomingKey: key, category });
      patch(id, { status: "done", note: "Added — add alt text before placing" });
      onAdded(asset);
    } catch (err) {
      patch(id, { status: "failed", note: err instanceof Error ? err.message : "Upload failed." });
    }
  }

  async function addFiles(list: FileList) {
    const files = Array.from(list);
    const queue: { id: number; file: File }[] = [];
    const fresh: Row[] = files.map((file) => {
      const id = nextId.current++;
      const check = checkLibraryUpload(file.name, file.size);
      if (!check.ok) return { id, name: file.name, status: "failed", note: check.reason };
      queue.push({ id, file });
      return { id, name: file.name, status: "waiting", note: "" };
    });
    setRows((r) => [...r, ...fresh]);
    if (queue.length === 0) return;
    setRunning(true);
    const worker = async () => {
      while (queue.length > 0) {
        const next = queue.shift()!;
        await uploadOne(next.id, next.file);
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    setRunning(false);
  }

  return (
    <section className="border border-border p-5">
      <p className="text-xs uppercase tracking-[0.2em] text-muted">Upload to library</p>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <label className="text-sm text-foreground">
          Category{" "}
          <select
            value={category}
            disabled={running}
            onChange={(e) => setCategory(e.target.value as MediaCategory)}
            className="ml-2 border border-border bg-background px-2 py-1"
          >
            {MEDIA_CATEGORIES.map((c) => (
              <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>
            ))}
          </select>
        </label>
        <button
          type="button"
          disabled={running}
          onClick={() => inputRef.current?.click()}
          className="border border-foreground px-5 py-2 text-xs uppercase tracking-[0.2em] text-foreground hover:bg-foreground hover:text-background disabled:opacity-50"
        >
          {running ? "Uploading…" : "Choose photos"}
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,image/avif"
          className="hidden"
          onChange={(e) => {
            if (e.target.files) addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <span className="text-xs text-muted">JPG, PNG, WebP or AVIF up to 96 MB. Location data is removed.</span>
      </div>
      {rows.length > 0 && (
        <ul className="mt-4 divide-y divide-border border-y border-border text-sm">
          {rows.map((r) => (
            <li key={r.id} className="flex justify-between gap-3 py-2">
              <span className="truncate">{r.name}</span>
              <span className={`shrink-0 text-xs ${r.status === "failed" ? "text-red-700" : r.status === "done" ? "text-accent" : "text-muted"}`}>
                {r.status === "processing" ? "Processing…" : r.note || r.status}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
