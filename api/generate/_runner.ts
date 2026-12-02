import { buildVideoRequest, summarizeMedia } from "../../server/video-body.js";
import { refundCredits, settleCredits } from "../../server/credits.js";
import { getFirestore } from "../../server/firebase.js";
import { usdToZarCents } from "../../server/model-prices.js";
import { saveBlob, hasBlobStorage } from "../_blob-store.js";
import {
  GenerationError,
  OR_BASE,
  isCompleted,
  isFailed,
  orFetch,
  orHeaders,
  orGet,
  contentUrls,
  imageInputUrl,
  publicInputUrl,
  usageCostUsd,
  videoStatus,
  applySeedanceEditOverrides,
  type ValidPlane,
} from "./_core.js";
import { getJob, updateJob, type JobRecord, type JobSource } from "./_store.js";

/** A job that has not reached its provider after this long is presumed lost. */
const SUBMIT_GRACE_MS = 3 * 60_000;
/** A render that never reaches a terminal state releases its hold after this. */
const JOB_TIMEOUT_MS = 20 * 60_000;
/** One poll owns a job for this window so two tabs cannot both finish it. */
const ADVANCE_LEASE_MS = 90_000;

function urlsOf(media: ValidPlane["media"], role: string): string[] {
  const list = media[role];
  return Array.isArray(list) ? list.map((item) => item.url).filter(Boolean) : [];
}

/* -------------------------------- media io ------------------------------- */

async function storeRemote(
  url: string,
  options: { prefix: string; fallbackType: string; headers?: Record<string, string>; optional?: boolean },
): Promise<JobSource | null> {
  if (!hasBlobStorage()) {
    return options.optional ? null : { kind: "url", url };
  }
  try {
    const response = await fetch(url, { headers: options.headers });
    if (!response.ok) throw new Error(`Media download failed (${response.status})`);
    const contentType =
      response.headers.get("content-type")?.split(";")[0]?.trim() || options.fallbackType;
    const buffer = Buffer.from(await response.arrayBuffer());
    const saved = await saveBlob(buffer, contentType, options.prefix);
    return { kind: "blob", id: saved.id, url: saved.url, contentType };
  } catch (error) {
    if (options.optional) {
      console.warn("[Studio] Kept the provider link; could not archive the result:", error);
      return { kind: "url", url, contentType: options.fallbackType };
    }
    throw error;
  }
}

/* ------------------------------- submission ------------------------------ */

async function createImage(plane: ValidPlane, requestId: string, key: string): Promise<JobSource[]> {
  const inputs: Array<Record<string, unknown>> = [];
  for (const url of urlsOf(plane.media, "reference")) {
    inputs.push({ type: "image_url", image_url: { url: await imageInputUrl(url) } });
  }
  for (const url of urlsOf(plane.media, "start")) {
    inputs.push({ type: "image_url", image_url: { url: await imageInputUrl(url) } });
  }

  const body: Record<string, unknown> = {
    model: plane.model.providerModel,
    prompt: plane.prompt,
    response_format: "url",
  };
  if (inputs.length) body.input_references = inputs;
  if (plane.settings.aspectRatio) body.aspect_ratio = plane.settings.aspectRatio;
  if (plane.settings.resolution) body.resolution = plane.settings.resolution;
  if (plane.settings.outputFormat) body.output_format = plane.settings.outputFormat;

  const data = await orFetch("/images", key, body);
  const entries = Array.isArray(data.data) ? data.data : [];
  if (!entries.length) throw new GenerationError("OpenRouter returned no images", 502);

  const sources: JobSource[] = [];
  for (const entry of entries) {
    const record = entry !== null && typeof entry === "object" ? (entry as Record<string, unknown>) : {};
    const base64 = typeof record.b64_json === "string" ? record.b64_json : "";
    const contentType =
      typeof record.media_type === "string" && record.media_type ? record.media_type : "image/png";

    if (base64) {
      if (!hasBlobStorage()) {
        throw new GenerationError(
          "Generated media storage is not configured. The administrator must add a Vercel Blob store.",
          503,
        );
      }
      const saved = await saveBlob(
        Buffer.from(base64, "base64"),
        contentType,
        `results/${requestId}`,
      );
      sources.push({ kind: "blob", id: saved.id, url: saved.url, contentType });
      continue;
    }

    const remote = typeof record.url === "string" ? record.url : "";
    if (!remote) continue;
    const stored = await storeRemote(remote, {
      prefix: `results/${requestId}`,
      fallbackType: contentType,
      optional: true,
    });
    if (stored) sources.push(stored);
  }

  if (!sources.length) throw new GenerationError("OpenRouter returned no decodable images", 502);
  return sources;
}

async function submitVideo(plane: ValidPlane, key: string): Promise<string> {
  const prepared: ValidPlane["media"] = {};
  for (const [role, list] of Object.entries(plane.media)) {
    const out: Array<Record<string, unknown> & { url: string }> = [];
    for (const item of list) {
      const url =
        role === "video" || role === "audio"
          ? await publicInputUrl(item.url, "", key)
          : await imageInputUrl(item.url);
      out.push({ ...item, url });
    }
    prepared[role] = out;
  }

  const body = buildVideoRequest(
    { model: plane.model, prompt: plane.prompt, media: prepared, settings: plane.settings },
    (url: string) => url,
    (url: string) => url,
  );

  /* Seedance treats a clip input as an edit: the output must inherit the
     source's geometry and length. The provider rejects the composer's normal
     ratio/duration with a hard 400 in that case. */
  applySeedanceEditOverrides(plane, body);

  const submit = await orFetch("/videos", key, body);
  const id = submit.id ?? submit.request_id ?? (submit.data as Record<string, unknown>)?.id;
  if (typeof id !== "string" || !id) {
    throw new GenerationError("OpenRouter did not return a job id", 502);
  }
  return id;
}

/** Settle (or release) the reservation. Never let a ledger blip hide a result. */
async function settle(job: JobRecord, costUsd: number | undefined): Promise<number | undefined> {
  const actualCostCents =
    job.billable && typeof costUsd === "number" && Number.isFinite(costUsd) && costUsd >= 0
      ? usdToZarCents(costUsd)
      : undefined;
  try {
    await settleCredits(getFirestore(), {
      userId: job.ownerId,
      requestId: job.requestId,
      costCents: actualCostCents,
      reason: "AI generation completed",
      metadata: { providerJobId: job.providerJobId ?? null, costUsd: costUsd ?? null },
    });
  } catch (error) {
    console.error(`[Credits] Could not settle ${job.requestId}:`, (error as Error).message);
  }
  return actualCostCents;
}

async function failJob(job: JobRecord, message: string): Promise<void> {
  try {
    await refundCredits(getFirestore(), {
      userId: job.ownerId,
      requestId: job.requestId,
      reason: message.slice(0, 1_000),
    });
  } catch (error) {
    console.error(`[Credits] Could not refund ${job.requestId}:`, (error as Error).message);
  }
  await updateJob(job.requestId, {
    status: "failed",
    error: message,
    finishedAt: Date.now(),
    advancingAt: 0,
  });
}

async function completeJob(
  job: JobRecord,
  input: {
    surface: "image" | "video";
    sources: JobSource[];
    costUsd?: number;
    usage?: Record<string, unknown>;
    providerJobId?: string;
    providerUrls?: string[];
    providerUrlsExpireAt?: number | null;
    settle: boolean;
  },
): Promise<void> {
  const chargedCents = input.settle ? await settle(job, input.costUsd) : undefined;
  await updateJob(job.requestId, {
    status: "completed",
    surface: input.surface,
    sources: input.sources,
    urls: contentUrls(job.requestId, input.sources.length),
    costUsd: input.costUsd,
    chargedCents,
    usage: input.usage,
    providerJobId: input.providerJobId,
    providerUrls: input.providerUrls,
    providerUrlsExpireAt: input.providerUrlsExpireAt,
    error: "",
    finishedAt: Date.now(),
    settled: true,
    advancingAt: 0,
  });
}

/**
 * Start a run and return as soon as it is owned by an upstream job.
 *
 * Images answer in one request, so they finish here. Videos only return an id:
 * Vercel freezes a function once it responds, so the render is advanced by the
 * studio's status polls instead of a background loop.
 */
export async function submitJob(
  job: JobRecord,
  plane: ValidPlane,
  key: string,
): Promise<void> {
  try {
    await updateJob(job.requestId, {
      attachments: summarizeMedia(plane.media) as Record<string, string[]>,
    });

    if (plane.model.surface === "image") {
      const sources = await createImage(plane, job.requestId, key);
      await completeJob(job, { surface: "image", sources, settle: true });
      return;
    }

    const providerJobId = await submitVideo(plane, key);
    await updateJob(job.requestId, {
      status: "running",
      providerJobId,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    /* Never leave a hold on an account because the submit itself failed. */
    await failJob(job, message);
    if (error instanceof GenerationError) throw error;
    throw new GenerationError(message, 502);
  }
}

/** Claim the right to advance one active job. Returns null when another poll
 *  holds the lease or the job is already terminal. */
async function claimJob(requestId: string): Promise<JobRecord | null> {
  if (!requestId) return null;
  const ref = getFirestore().doc(`generationJobs/${requestId}`);
  type LeaseTransaction = {
    get(target: unknown): Promise<{ exists: boolean; data(): unknown }>;
    set(target: unknown, value: unknown, options?: unknown): void;
  };
  return getFirestore().runTransaction(async (transaction: LeaseTransaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) return null;
    const job = snapshot.data() as JobRecord;
    if (job.status !== "running" && job.status !== "queued") return null;
    const now = Date.now();
    const held = Number(job.advancingAt) || 0;
    if (held && now - held < ADVANCE_LEASE_MS) return null;
    transaction.set(ref, { advancingAt: now }, { merge: true });
    return { ...job, advancingAt: now };
  });
}

/**
 * Ask OpenRouter once and finish the job if the render is done. Called from
 * status polls and from an explicit recovery press.
 */
export async function advanceJob(
  requestId: string,
  key: string,
  options: { force?: boolean } = {},
): Promise<JobRecord | null> {
  const job = options.force ? await getJob(requestId) : await claimJob(requestId);
  if (!job) return null;
  if (job.status !== "running" && job.status !== "queued") return job;

  if (!job.providerJobId) {
    const age = Date.now() - (Number(job.createdAt) || 0);
    if (age > SUBMIT_GRACE_MS) {
      await failJob(job, "The provider never acknowledged this run. Your credits were returned.");
      return { ...job, status: "failed" };
    }
    if (!options.force) {
      await updateJob(job.requestId, { advancingAt: 0 });
    }
    return jobsafe(job);
  }

  const age = Date.now() - (Number(job.createdAt) || 0);
  if (age > JOB_TIMEOUT_MS) {
    await failJob(job, "The provider did not finish this run in time. Your credits were returned.");
    return { ...job, status: "failed" };
  }

  try {
    const status = await orGet(`/videos/${encodeURIComponent(job.providerJobId)}`, key);
    const parsed = videoStatus(status);

    if (isCompleted(parsed.state)) {
      const remote: Array<{ url: string; headers?: Record<string, string> }> = parsed.providerUrls.map(
        (url) => ({ url }),
      );
      if (!remote.length) {
        remote.push({
          url: `${OR_BASE}/videos/${encodeURIComponent(job.providerJobId)}/content`,
          headers: orHeaders(key),
        });
      }

      const sources: JobSource[] = [];
      for (const entry of remote) {
        const stored = await storeRemote(entry.url, {
          prefix: `results/${job.requestId}`,
          fallbackType: "video/mp4",
          headers: entry.headers,
          optional: !entry.headers,
        });
        if (stored) sources.push(stored);
      }
      if (!sources.length) {
        await failJob(job, "OpenRouter finished the render but its file could not be downloaded.");
        return { ...job, status: "failed" };
      }

      const costUsd = usageCostUsd(parsed.usage);
      await completeJob(job, {
        surface: "video",
        sources,
        costUsd,
        usage: parsed.usage,
        providerJobId: job.providerJobId,
        providerUrls: parsed.providerUrls,
        providerUrlsExpireAt: parsed.providerUrlsExpireAt,
        settle: true,
      });
      return getJob(job.requestId);
    }

    if (isFailed(parsed.state)) {
      await failJob(job, `OpenRouter job failed: ${parsed.error || parsed.state}`);
      return { ...job, status: "failed", error: parsed.error || parsed.state };
    }

    await updateJob(job.requestId, {
      providerUrls: parsed.providerUrls.length ? parsed.providerUrls : job.providerUrls,
      providerUrlsExpireAt: parsed.providerUrlsExpireAt ?? job.providerUrlsExpireAt,
      advancingAt: 0,
    });
    return jobsafe(job);
  } catch (error) {
    const status = Number((error as { status?: unknown })?.status);
    if (error instanceof GenerationError && status < 500 && status !== 429) {
      /* The provider rejected this job itself (bad key, no credit, unknown
         id). Retrying cannot help, and the hold must be released now. */
      await failJob(job, error.message);
      return { ...job, status: "failed", error: error.message };
    }
    /* A transient provider or network error must not kill a paid render. The
       next poll gets a fresh lease and asks again. */
    console.warn(`[Studio] Status check failed for ${job.requestId}:`, (error as Error).message);
    if (!options.force) await updateJob(job.requestId, { advancingAt: 0 });
    return jobsafe(job);
  }
}

/** A shallow copy that preserves the caller's view without the lease field. */
function jobsafe(job: JobRecord): JobRecord {
  return { ...job, advancingAt: 0 } as JobRecord;
}

/** Re-read the provider for a run the studio believes is lost. Never starts a
 *  new render; it only fetches a result already paid for. */
export async function recoverJob(
  job: JobRecord,
  key: string,
): Promise<{ state: string; recovered: boolean; job: JobRecord }> {
  if (!job.providerJobId) {
    throw new GenerationError("This run has no provider job id to recover", 404);
  }

  const status = await orGet(`/videos/${encodeURIComponent(job.providerJobId)}`, key);
  const parsed = videoStatus(status);
  if (!isCompleted(parsed.state)) {
    return { state: parsed.state || "unknown", recovered: false, job: await getJob(job.requestId) ?? job };
  }

  const remote = parsed.providerUrls.map((url) => ({ url, headers: undefined as Record<string, string> | undefined }));
  if (!remote.length) {
    remote.push({
      url: `${OR_BASE}/videos/${encodeURIComponent(job.providerJobId)}/content`,
      headers: orHeaders(key),
    });
  }

  const sources: JobSource[] = [];
  for (const entry of remote) {
    const stored = await storeRemote(entry.url, {
      prefix: `results/${job.requestId}`,
      fallbackType: "video/mp4",
      headers: entry.headers,
      optional: !entry.headers,
    });
    if (stored) sources.push(stored);
  }
  if (!sources.length) throw new GenerationError("OpenRouter returned no downloadable video", 502);

  const alreadySettled = job.status === "completed" || job.settled === true;
  await completeJob(job, {
    surface: "video",
    sources,
    costUsd: usageCostUsd(parsed.usage) ?? job.costUsd,
    usage: Object.keys(parsed.usage).length ? parsed.usage : job.usage,
    providerJobId: job.providerJobId,
    providerUrls: parsed.providerUrls,
    providerUrlsExpireAt: parsed.providerUrlsExpireAt,
    settle: alreadySettled ? false : job.status !== "failed",
  });
  return { state: parsed.state, recovered: true, job: (await getJob(job.requestId)) ?? job };
}

export { };
