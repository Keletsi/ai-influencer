import type { VercelRequest, VercelResponse } from "@vercel/node";

import { requireUser } from "../../../_auth.js";
import { canAccessJob } from "../../_core.js";
import { getJob } from "../../_store.js";

const PASS_THROUGH = [
  "content-type",
  "content-length",
  "content-range",
  "accept-ranges",
  "etag",
  "last-modified",
];

/**
 * GET /api/generate/content/:requestId/:index — the studio's stable file URL.
 *
 * Results live in Blob storage; this route streams them through the app's own
 * origin so downloads do not depend on the store's CORS policy. Streaming also
 * keeps large videos under Functions' 4.5 MB buffered-response limit.
 */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    res.status(405).json({ error: "Method not allowed." });
    return;
  }

  const user = await requireUser(req, res);
  if (!user) return;

  const requestId = String(req.query.requestId ?? "");
  const index = Number(req.query.index);
  if (!Number.isInteger(index) || index < 0) {
    res.status(404).json({ error: "Not found" });
    return;
  }

  const job = await getJob(requestId);
  if (!canAccessJob(job, user) || !job) {
    res.status(404).json({ error: "Not found" });
    return;
  }

  const source = job.sources?.[index];
  if (!source?.url) {
    res.status(404).json({ error: "Content missing" });
    return;
  }

  const rangeHeader = req.headers.range;
  const range = Array.isArray(rangeHeader) ? rangeHeader[0] : rangeHeader;

  let upstream: Response;
  try {
    upstream = await fetch(source.url, {
      method: req.method === "HEAD" ? "HEAD" : "GET",
      headers: range ? { Range: range } : undefined,
    });
  } catch {
    res.status(502).json({ error: "The media store could not be reached." });
    return;
  }

  if (!upstream.ok && upstream.status !== 206) {
    res.status(404).json({ error: "Content missing" });
    return;
  }

  res.status(upstream.status === 206 ? 206 : 200);
  for (const name of PASS_THROUGH) {
    const value = upstream.headers.get(name);
    if (value) res.setHeader(name, value);
  }
  if (!upstream.headers.get("content-type")) {
    res.setHeader("Content-Type", source.contentType || "application/octet-stream");
  }
  res.setHeader("Cache-Control", "private, max-age=3600");

  if (req.method === "HEAD" || !upstream.body) {
    res.end();
    return;
  }

  const reader = upstream.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && !res.write(Buffer.from(value))) {
        await new Promise<void>((resolve) => res.once("drain", resolve));
      }
    }
  } catch (error) {
    console.error("[Studio] Content stream interrupted:", error);
  } finally {
    res.end();
  }
}
