import { randomUUID } from "node:crypto";

import { put } from "@vercel/blob";

/**
 * Uploads and generated media live in Vercel Blob rather than a function's
 * disk: serverless instances are frozen and replaced, so `/tmp` is not a store.
 * Blob also sidesteps the 4.5 MB request/response body limit on Functions —
 * the browser uploads straight to the store, and results are served from it by
 * URL (proxied same-origin by the content route so downloads keep working).
 */
export interface SavedBlob {
  /** Blob pathname, kept so a stored result can be found again. */
  id: string;
  url: string;
  contentType: string;
  size: number;
}

export function hasBlobStorage(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}

export async function saveBlob(
  buffer: Buffer,
  contentType: string,
  prefix = "media",
): Promise<SavedBlob> {
  const type = contentType || "application/octet-stream";
  const pathname = `${prefix.replace(/\/+$/, "")}/${Date.now()}-${randomUUID()}`;
  const blob = await put(pathname, buffer, {
    access: "public",
    contentType: type,
    addRandomSuffix: false,
  });
  return { id: blob.pathname, url: blob.url, contentType: type, size: buffer.length };
}
