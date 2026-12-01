/**
 * Attach a file from the composer. Uploads go through the local server,
 * which stores the bytes and hands back a same-origin URL — the providers
 * receive either that path (converted to a data URI server-side where they
 * accept one) or a public URL minted from PUBLIC_URL.
 */
export async function uploadMedia(file: File): Promise<{ url: string }> {
  /* The server takes the file's raw bytes and reads its name from a header
     (POST /api/uploads). Posting FormData here wrapped the bytes in a multipart
     envelope that the server stored verbatim, so the saved "image" could never
     be decoded and its thumbnail came back blank. */
  const name = file.name.replace(/[^\x20-\x7E]/g, "_") || "upload.bin";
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
