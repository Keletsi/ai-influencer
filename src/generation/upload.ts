import { upload } from "@vercel/blob/client";

function safeName(file: File): string {
  return file.name.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 120) || "upload.bin";
}

async function uploadRaw(file: File, name: string): Promise<{ url: string }> {
  const response = await fetch("/api/uploads", {
    method: "POST",
    headers: {
      "Content-Type": file.type || "application/octet-stream",
      "x-filename": name,
    },
    body: file,
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error((data.error as string | undefined) ?? "Upload failed");
  }
  const data = (await response.json()) as { url?: unknown };
  if (typeof data.url !== "string" || !data.url) throw new Error("Upload response missing url");
  return { url: data.url };
}

/**
 * Attach a file from the composer.
 *
 * In production the browser uploads straight to Vercel Blob after asking
 * `/api/uploads` for a short-lived token; the bytes never squeeze through a
 * Function's 4.5 MB body limit. The local Express server has no Blob store, so
 * localhost keeps using its raw-bytes endpoint.
 */
export async function uploadMedia(file: File): Promise<{ url: string }> {
  const name = safeName(file);
  const host = typeof window === "undefined" ? "" : window.location.hostname;
  const local =
    import.meta.env.DEV ||
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "[::1]" ||
    host === "::1";

  if (local) return uploadRaw(file, name);

  const blob = await upload(`uploads/${Date.now()}-${name}`, file, {
    access: "public",
    handleUploadUrl: "/api/uploads",
    contentType: file.type || "application/octet-stream",
    /* Clips are large; multipart parallelises them and retries each part. */
    multipart: file.size > 8 * 1024 * 1024,
  });
  if (!blob?.url) throw new Error("Upload did not return a URL");
  return { url: blob.url };
}
