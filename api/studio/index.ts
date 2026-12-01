import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import type { VercelRequest, VercelResponse } from "@vercel/node";

import { randomUUID } from "node:crypto";

import { reserveCredits } from "../../server/credits.js";
import { getFirestore } from "../../server/firebase.js";
import { estimateModelCostCents } from "../../server/model-prices.js";
import {
  keyFingerprint,
  optionalUser,
  requestOrigin,
  requireUser,
  resolveOpenRouterKey,
} from "../_auth.js";
import {
  assertVideoSettings,
  canAccessJob,
  jobView,
  validatePlane,
} from "../generate/_core.js";
import { advanceJob, recoverJob, submitJob } from "../generate/_runner.js";
import { createJob, getJob, listJobs, type JobRecord } from "../generate/_store.js";

const MAX_STATUS_IDS = 40;
const RUN_LIMIT = 50;
const RUN_MAX_LIMIT = 200;
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

function errorStatus(error: unknown): number {
  const status = (error as { status?: unknown })?.status;
  return typeof status === "number" && status >= 400 && status < 600 ? status : 400;
}

function methodNotAllowed(res: VercelResponse, allow: string): void {
  res.setHeader("Allow", allow);
  res.status(405).json({ error: "Method not allowed." });
}

/* ------------------------------- generation ------------------------------ */

async function handleSubmit(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== "POST") {
    methodNotAllowed(res, "POST");
    return;
  }
  res.setHeader("Cache-Control", "no-store");

  const user = await requireUser(req, res);
  if (!user) return;

  const { key, source } = resolveOpenRouterKey(req, user.role);
  if (!key) {
    res.status(503).json({
      error:
        "Generation is not configured yet. The administrator must set OPENROUTER_API_KEY on the deployment.",
    });
    return;
  }

  try {
    const plane = validatePlane(req.body);
    if (plane.model.surface === "video") await assertVideoSettings(plane, key);
    const requestId = randomUUID();
    const costCents =
      user.role === "admin"
        ? 0
        : estimateModelCostCents(plane.model.providerModel, plane.settings, {
            surface: plane.model.surface,
          });

    const reservation = await reserveCredits(getFirestore(), {
      userId: user.uid,
      requestId,
      amountCents: costCents,
      provider: plane.provider,
      providerModel: plane.model.providerModel,
      kind: plane.model.surface,
      credentialSource: source,
      reason: "AI generation reservation",
      metadata: {
        modelId: plane.model.id,
        duration: plane.settings.duration ?? null,
        resolution: plane.settings.resolution ?? null,
        estimatedCostCents: costCents,
      },
    });

    res.setHeader("X-Credits-Balance-Cents", String(reservation.user.balanceCents));

    const job: JobRecord = {
      requestId,
      ownerId: user.uid,
      billable: source === "server" && user.role !== "admin",
      provider: "openrouter",
      providerModel: plane.model.providerModel,
      model: plane.model.id,
      surface: plane.model.surface,
      prompt: plane.prompt,
      status: "queued",
      createdAt: Date.now(),
      origin: requestOrigin(req),
    };
    await createJob(job);

    try {
      await submitJob(job, plane, key);
    } catch (error) {
      res.status(errorStatus(error)).json({
        error: error instanceof Error ? error.message : String(error),
      });
      return;
    }

    res.status(200).json({
      requestId,
      provider: plane.provider,
      balanceCents: reservation.user.balanceCents,
      reservedCents: reservation.user.reservedCents,
    });
  } catch (error) {
    res.status(errorStatus(error)).json({
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

async function handleStatus(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    methodNotAllowed(res, "GET, HEAD");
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
    .slice(0, MAX_STATUS_IDS);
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

async function handleRuns(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    methodNotAllowed(res, "GET, HEAD");
    return;
  }
  res.setHeader("Cache-Control", "no-store");

  const user = await requireUser(req, res);
  if (!user) return;

  const requested = Number(req.query.limit);
  const limit =
    Number.isFinite(requested) && requested > 0
      ? Math.min(Math.floor(requested), RUN_MAX_LIMIT)
      : RUN_LIMIT;
  const onlyAvailable = req.query.available === "1";

  try {
    const { key } = resolveOpenRouterKey(req, user.role);
    let jobs = await listJobs(user, limit);

    /* Opening the studio is also a chance to finish a render whose tab was
       closed past the polling window. */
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
    res.status(503).json({ error: error instanceof Error ? error.message : String(error) });
  }
}

async function handleRecover(
  req: VercelRequest,
  res: VercelResponse,
  requestId: string,
): Promise<void> {
  if (req.method !== "POST") {
    methodNotAllowed(res, "POST");
    return;
  }
  res.setHeader("Cache-Control", "no-store");

  const user = await requireUser(req, res);
  if (!user) return;

  const job = await getJob(requestId);
  if (!job || !canAccessJob(job, user)) {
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
    const status = errorStatus(error);
    res.status(status === 400 ? 502 : status).json({
      error: error instanceof Error ? error.message : String(error),
      job: jobView(job),
    });
  }
}

const PASS_THROUGH = [
  "content-type",
  "content-length",
  "content-range",
  "accept-ranges",
  "etag",
  "last-modified",
];

async function handleContent(
  req: VercelRequest,
  res: VercelResponse,
  requestId: string,
  rawIndex: string,
): Promise<void> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    methodNotAllowed(res, "GET, HEAD");
    return;
  }

  const user = await requireUser(req, res);
  if (!user) return;

  const index = Number(rawIndex);
  if (!Number.isInteger(index) || index < 0) {
    res.status(404).json({ error: "Not found" });
    return;
  }

  const job = await getJob(requestId);
  if (!job || !canAccessJob(job, user)) {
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

/* ------------------------------- providers ------------------------------- */

async function handleHealth(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    methodNotAllowed(res, "GET, HEAD");
    return;
  }
  res.setHeader("Cache-Control", "no-store");

  const user = await optionalUser(req);
  const { key, source } = resolveOpenRouterKey(req, user?.role ?? "user");
  const origin = requestOrigin(req);

  res.status(200).json({
    status: "ok",
    service: "motion-studio",
    openrouter: {
      configured: Boolean(key),
      source,
      /* A browser key belongs to the caller; the deployment key is never
         described beyond "server". */
      keyFingerprint: source === "byok" ? keyFingerprint(key) : null,
    },
    publicUrl: origin,
    canHostVideo: Boolean(origin),
  });
}

/* --------------------------------- uploads ------------------------------- */

async function handleUploads(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== "POST") {
    methodNotAllowed(res, "POST");
    return;
  }
  res.setHeader("Cache-Control", "no-store");

  const user = await requireUser(req, res);
  if (!user) return;

  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    res.status(503).json({ error: "Upload storage is not configured." });
    return;
  }

  try {
    const result = await handleUpload({
      body: req.body as HandleUploadBody,
      request: req,
      onBeforeGenerateToken: async () => ({
        allowedContentTypes: ["image/*", "video/*", "audio/*", "application/octet-stream"],
        maximumSizeInBytes: MAX_UPLOAD_BYTES,
        addRandomSuffix: true,
        tokenPayload: JSON.stringify({ uid: user.uid }),
      }),
    });
    res.status(200).json(result);
  } catch (error) {
    res.status(400).json({
      error: error instanceof Error ? error.message : "Upload could not be started.",
    });
  }
}

/* -------------------------------- dispatch ------------------------------- */

/**
 * One function for the studio's API surface.
 *
 * Vercel's Hobby plan allows twelve Serverless Functions per deployment and
 * builds one for every route file. `vercel.json` rewrites `/api/generate`,
 * `/api/uploads` and `/api/providers/health` here; the public URLs the browser
 * already calls are unchanged.
 */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const route = typeof req.query.route === "string" ? req.query.route : "";
  const requestId = typeof req.query.requestId === "string" ? req.query.requestId : "";
  const index = typeof req.query.index === "string" ? req.query.index : "";

  if (route === "submit") return handleSubmit(req, res);
  if (route === "status") return handleStatus(req, res);
  if (route === "runs") return handleRuns(req, res);
  if (route === "recover" && requestId) return handleRecover(req, res, requestId);
  if (route === "content" && requestId) return handleContent(req, res, requestId, index);
  if (route === "uploads") return handleUploads(req, res);
  if (route === "health") return handleHealth(req, res);

  res.status(404).json({ error: "Not found" });
}
