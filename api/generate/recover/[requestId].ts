import type { VercelRequest, VercelResponse } from "@vercel/node";

import { requireUser, resolveOpenRouterKey } from "../../_auth.js";
import { canAccessJob, jobView } from "../_core.js";
import { recoverJob } from "../_runner.js";
import { getJob } from "../_store.js";

/** POST /api/generate/recover/:requestId — re-read a render already paid for. */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ error: "Method not allowed." });
    return;
  }
  res.setHeader("Cache-Control", "no-store");

  const user = await requireUser(req, res);
  if (!user) return;

  const requestId = String(req.query.requestId ?? "");
  const job = await getJob(requestId);
  if (!canAccessJob(job, user) || !job) {
    res.status(404).json({ error: "Unknown run" });
    return;
  }

  const { key } = resolveOpenRouterKey(req, user.role);
  if (!key) {
    res.status(503).json({
      error: "Recovery is not configured. The administrator must set OPENROUTER_API_KEY.",
      job: jobView(job),
    });
    return;
  }

  try {
    const result = await recoverJob(job, key);
    res.status(200).json({ ...result, job: jobView(result.job) });
  } catch (error) {
    const status = Number((error as { status?: unknown })?.status);
    res.status(status >= 400 && status < 600 ? status : 502).json({
      error: error instanceof Error ? error.message : String(error),
      job: jobView(job),
    });
  }
}
