import type { VercelRequest, VercelResponse } from "@vercel/node";

import { requireUser, resolveOpenRouterKey } from "../_auth.js";
import { jobView } from "./_core.js";
import { advanceJob } from "./_runner.js";
import { listJobs } from "./_store.js";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

/** GET /api/generate/runs — the durable log the studio uses to restore a
 *  result that never reached browser history. */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    res.status(405).json({ error: "Method not allowed." });
    return;
  }
  res.setHeader("Cache-Control", "no-store");

  const user = await requireUser(req, res);
  if (!user) return;

  const requested = Number(req.query.limit);
  const limit =
    Number.isFinite(requested) && requested > 0
      ? Math.min(Math.floor(requested), MAX_LIMIT)
      : DEFAULT_LIMIT;
  const onlyAvailable = req.query.available === "1";

  try {
    const { key } = resolveOpenRouterKey(req, user.role);
    let jobs = await listJobs(user, limit);

    /* Opening the studio is also a chance to finish a render whose tab was
       closed past the polling window. Advancing a few is enough to keep the
       log honest; the rest move when their own status poll next runs. */
    if (key) {
      const active = jobs
        .filter((job) => (job.status === "running" || job.status === "queued") && job.providerJobId)
        .slice(0, 4);
      if (active.length) {
        await Promise.allSettled(active.map((job) => advanceJob(job.requestId, key)));
        jobs = await listJobs(user, limit);
      }
    }

    const runs = jobs.filter((job) => !onlyAvailable || Boolean(job.sources?.length)).map(jobView);
    res.status(200).json({ runs });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(503).json({ error: message });
  }
}
