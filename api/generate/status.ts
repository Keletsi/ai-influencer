import type { VercelRequest, VercelResponse } from "@vercel/node";

import { requireUser, resolveOpenRouterKey } from "../_auth.js";
import { advanceJob } from "./_runner.js";
import { canAccessJob, jobView } from "./_core.js";
import { getJob } from "./_store.js";

const MAX_IDS = 40;

/** GET /api/generate/status?requestIds=a,b — one batched poll that also
 *  advances each active provider job, because functions cannot run in the
 *  background after they respond. */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    res.status(405).json({ error: "Method not allowed." });
    return;
  }
  res.setHeader("Cache-Control", "no-store");

  const user = await requireUser(req, res);
  if (!user) return;

  const raw = typeof req.query.requestIds === "string" ? req.query.requestIds : "";
  const ids = raw
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean)
    .slice(0, MAX_IDS);
  if (ids.length === 0) {
    res.status(400).json({ error: "Missing requestIds" });
    return;
  }

  const { key } = resolveOpenRouterKey(req, user.role);

  await Promise.allSettled(
    ids.map(async (id) => {
      const job = await getJob(id);
      if (!job || !canAccessJob(job, user)) return;
      if (job.status !== "running" && job.status !== "queued") return;
      if (!key) return;
      await advanceJob(id, key);
    }),
  );

  const rows = await Promise.all(ids.map((id) => getJob(id)));
  res.status(200).json({
    statuses: rows.map((job, index) =>
      canAccessJob(job, user) && job ? jobView(job) : { requestId: ids[index], status: "unknown" },
    ),
  });
}
