// Browser-side helpers shared by the admin uploaders (galleries, library).

// PUT a blob to a signed URL with progress. Resolves with the ETag header
// (needed to finish a multipart upload; R2's CORS rule must expose it).
export function putWithProgress(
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

// JSON call to an admin API route; throws with the route's error message.
export async function adminApi<T>(url: string, body?: unknown, method?: string): Promise<T> {
  const res = await fetch(url, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? "Something went wrong.");
  return data;
}
