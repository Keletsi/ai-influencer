import { getJob, updateJob, type JobRecord, type JobSource } from "./_store.js";

export const OR_BASE = "https://openrouter.ai/api/v1";
const CONTENT_PREFIX = "/api/generate/content/";

export class GenerationError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "GenerationError";
    this.status = status;
  }
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function firstValue(
  value: unknown,
  keys: string[],
): unknown {
  const record = asRecord(value);
  for (const key of keys) {
    const entry = record[key];
    if (entry !== undefined && entry !== null && entry !== "") return entry;
  }
  return undefined;
}

/* ------------------------------- validation ------------------------------ */

const UPSTREAM_ID = /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/i;

/** Models that cannot run without a source clip. Mirrors server/generation.js. */
const REQUIRES_VIDEO = new Map([
  ["black-forest-labs/flux-video-edit", "FLUX Video Edit"],
  ["black-forest-labs/flux-video-upscale", "FLUX Video Upscale"],
  ["runway/aleph-2", "Runway Aleph 2"],
]);

export interface ValidPlane {
  model: {
    id: string;
    provider: "openrouter";
    providerModel: string;
    surface: "image" | "video";
  };
  provider: "openrouter";
  prompt: string;
  media: Record<string, Array<Record<string, unknown> & { url: string }>>;
  settings: Record<string, unknown>;
  mode?: string;
}

export function validatePlane(body: unknown): ValidPlane {
  const plane = asRecord(body);
  const provider = typeof plane.provider === "string" ? plane.provider : "";
  const providerModel = typeof plane.providerModel === "string" ? plane.providerModel : "";
  if (provider !== "openrouter" || !UPSTREAM_ID.test(providerModel)) {
    throw new GenerationError(`Unknown model: ${String(plane.model ?? providerModel)}`, 400);
  }
  const surface = plane.surface === "image" ? "image" : "video";

  const settings = { ...asRecord(plane.settings) };
  if (settings.duration !== undefined && settings.duration !== null && settings.duration !== "") {
    const seconds = Number(settings.duration);
    if (Number.isFinite(seconds)) settings.duration = seconds;
    else delete settings.duration;
  }

  const media: ValidPlane["media"] = {};
  for (const [role, list] of Object.entries(asRecord(plane.media))) {
    if (!Array.isArray(list)) continue;
    const clean = list
      .map((item) => asRecord(item))
      .filter((item): item is Record<string, unknown> & { url: string } => {
        return typeof item.url === "string" && item.url.length > 0;
      });
    if (clean.length) media[role] = clean;
  }

  const clipped = REQUIRES_VIDEO.get(providerModel);
  if (clipped && !(media.video?.length ?? 0)) {
    throw new GenerationError(
      `${clipped} needs a source clip. Attach a video in the composer, then generate again.`,
      400,
    );
  }

  return {
    model: {
      id: typeof plane.model === "string" && plane.model ? plane.model : providerModel,
      provider: "openrouter",
      providerModel,
      surface,
    },
    provider: "openrouter",
    prompt: typeof asRecord(plane.prompt).text === "string"
      ? String(asRecord(plane.prompt).text).trim()
      : "",
    media,
    settings,
    mode: typeof plane.mode === "string" ? plane.mode : undefined,
  };
}

/* --------------------------------- media --------------------------------- */

function contentRefOf(url: string): { requestId: string; index: number } | null {
  if (!url.startsWith(CONTENT_PREFIX)) return null;
  const [requestId, rawIndex] = url.slice(CONTENT_PREFIX.length).split("?")[0].split("/");
  const index = Number(rawIndex);
  if (!requestId || !Number.isInteger(index) || index < 0) return null;
  return { requestId, index };
}

/** Images are inlined: OpenRouter accepts data URIs for image inputs, and a
 *  public Blob URL passes through untouched. */
export async function imageInputUrl(url: string): Promise<string> {
  if (url.startsWith("data:")) return url;

  const content = contentRefOf(url);
  if (content) {
    const job = await getJob(content.requestId);
    const source = job?.sources?.[content.index];
    if (source?.kind === "blob" && source.url) return source.url;
    if (source?.kind === "url" && source.url) return source.url;
    throw new GenerationError("That generated image is no longer available. Generate it again.", 400);
  }

  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith("/api/")) {
    throw new GenerationError(
      "That attachment was stored on the old server and is gone. Upload it again.",
      400,
    );
  }
  return url;
}

/** Clips/audio need a public HTTPS URL; data URIs are rejected upstream. */
export async function publicInputUrl(
  url: string,
  _origin: string,
  key: string,
): Promise<string> {
  if (/^https?:\/\//i.test(url)) return url;

  const content = contentRefOf(url);
  if (content) {
    const job = await getJob(content.requestId);
    if (job) {
      const resolved = await resolveProviderUrl(job, content.index, key);
      if (resolved) return resolved;
    }
    throw new GenerationError(
      "OpenRouter needs the source clip as a public HTTPS URL. Generate the clip again so a fresh provider link exists.",
      400,
    );
  }

  if (url.startsWith("data:")) {
    throw new GenerationError("Video references need a public HTTPS URL; a data URI is not accepted.", 400);
  }
  throw new GenerationError("That clip is not reachable over public HTTPS.", 400);
}

/** Refresh a provider's signed output link when it has expired. */
export async function resolveProviderUrl(
  job: JobRecord,
  index: number,
  key: string,
): Promise<string | null> {
  const expiresAt = Number(job.providerUrlsExpireAt);
  const expired = Number.isFinite(expiresAt) && expiresAt > 0 && Date.now() / 1000 >= expiresAt;

  /* An archived result is durable and public; use it before any signed link. */
  const source = job.sources?.[index];
  if (source?.kind === "blob" && source.url) return source.url;

  const cached = job.providerUrls?.[index];
  if (typeof cached === "string" && cached && !expired) return cached;

  if (source?.kind === "url" && source.url && !expired) return source.url;
  if (!job.providerJobId) return null;

  try {
    const status = await orGet(`/videos/${encodeURIComponent(job.providerJobId)}`, key);
    const parsed = videoStatus(status);
    if (parsed.providerUrls.length) {
      await updateJob(job.requestId, {
        providerUrls: parsed.providerUrls,
        providerUrlsExpireAt: parsed.providerUrlsExpireAt,
      });
      return parsed.providerUrls[index] ?? parsed.providerUrls[0] ?? null;
    }
  } catch (error) {
    console.warn("[Studio] Could not refresh provider link:", error);
  }
  return null;
}

/** What `/videos/models` says one model accepts. */
export interface VideoSpec {
  durations?: number[];
  resolutions?: string[];
  ratios?: string[];
}

let videoSpecCache: { at: number; specs: Map<string, VideoSpec> } | null = null;

function stringList(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : undefined;
}

function numberList(value: unknown): number[] | undefined {
  return Array.isArray(value)
    ? value.filter((entry): entry is number => typeof entry === "number" && Number.isFinite(entry))
    : undefined;
}

/** Fetch and cache the provider's live video capabilities. */
async function videoSpecs(key: string): Promise<Map<string, VideoSpec>> {
  if (videoSpecCache && Date.now() - videoSpecCache.at < 10 * 60_000) return videoSpecCache.specs;
  const data = await orGet("/videos/models", key);
  const list = Array.isArray(data.data) ? data.data : [];
  const specs = new Map<string, VideoSpec>();
  for (const entry of list) {
    const record = asRecord(entry);
    const id = typeof record.id === "string" ? record.id : typeof record.model === "string" ? record.model : "";
    if (!id) continue;
    specs.set(id, {
      durations: numberList(record.supported_durations),
      resolutions: stringList(record.supported_resolutions),
      ratios: stringList(record.supported_aspect_ratios),
    });
  }
  videoSpecCache = { at: Date.now(), specs };
  return specs;
}

/** Reject settings the provider's own model list says it cannot run. */
export function validateVideoSettings(plane: ValidPlane, spec: VideoSpec): void {
  const duration = plane.settings.duration;
  const durations = spec.durations?.filter((value) => value > 0);
  if (
    typeof duration === "number" &&
    durations?.length &&
    !spec.durations?.includes(-1) &&
    !durations.includes(duration)
  ) {
    throw new GenerationError(
      `Duration ${duration}s is not supported for this model. Supported durations: ${durations.join(", ")}s.`,
      400,
    );
  }

  const resolution = plane.settings.resolution;
  if (
    typeof resolution === "string" &&
    resolution &&
    spec.resolutions?.length &&
    !spec.resolutions.includes(resolution)
  ) {
    throw new GenerationError(
      `Resolution ${resolution} is not supported for this model. Supported resolutions: ${spec.resolutions.join(", ")}.`,
      400,
    );
  }

  const ratio = plane.settings.aspectRatio;
  if (typeof ratio === "string" && ratio && spec.ratios?.length && !spec.ratios.includes(ratio)) {
    throw new GenerationError(
      `Aspect ratio ${ratio} is not supported for this model. Supported ratios: ${spec.ratios.join(", ")}.`,
      400,
    );
  }
}

/** Best-effort check before a reservation. A provider list outage must not
 *  block a run the user is waiting on, so it is deliberately swallowed. */
export async function assertVideoSettings(plane: ValidPlane, key: string): Promise<void> {
  try {
    const specs = await videoSpecs(key);
    const spec = specs.get(plane.model.providerModel);
    if (spec) validateVideoSettings(plane, spec);
  } catch (error) {
    if (error instanceof GenerationError && error.status === 400) throw error;
    console.warn("[Studio] Could not read provider video capabilities:", error);
  }
}

/**
 * Seedance treats a clip input as an edit: the output inherits the source's
 * geometry and length. OpenRouter rejects a fixed ratio/duration — and also
 * rejects the word "adaptive" in the ratio enum. The accepted shape is to
 * omit both and let the model fill them from the source.
 */
export function applySeedanceEditOverrides(
  plane: ValidPlane,
  body: Record<string, unknown>,
): boolean {
  const editing =
    /seedance/i.test(plane.model.providerModel) &&
    (plane.mode === "video-to-video" || (plane.media.video?.length ?? 0) > 0);
  if (!editing) return false;
  delete body.aspect_ratio;
  delete body.duration;
  return true;
}

/* ------------------------------- OpenRouter ------------------------------ */

export function orHeaders(key: string): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${key}`,
  };
  if (process.env.OPENROUTER_SITE_URL) headers["HTTP-Referer"] = process.env.OPENROUTER_SITE_URL;
  if (process.env.OPENROUTER_APP_NAME) headers["X-Title"] = process.env.OPENROUTER_APP_NAME;
  return headers;
}

function providerMessage(data: Record<string, unknown>): string {
  const error = data.error;
  if (typeof error === "string" && error) return error;
  if (error && typeof error === "object" && typeof asRecord(error).message === "string") {
    return String(asRecord(error).message);
  }
  if (typeof data.message === "string" && data.message) return data.message;
  return "";
}

function providerError(status: number, message: string): GenerationError {
  const clean = message.trim();
  const detail = clean ? ` OpenRouter said: “${clean}”` : "";
  if (status === 401 || status === 403) {
    return new GenerationError(
      `OpenRouter rejected the server key. The administrator must update OPENROUTER_API_KEY.${detail}`,
      502,
    );
  }
  if (status === 402) {
    return new GenerationError(
      `OpenRouter has insufficient credits. Add credits to the provider account, then try again.${detail}`,
      402,
    );
  }
  return new GenerationError(clean || `OpenRouter request failed (${status}).`, status >= 400 && status < 600 ? status : 502);
}

async function readUpstream(response: Response): Promise<Record<string, unknown>> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw providerError(response.status, providerMessage(asRecord(data)));
  return asRecord(data);
}

export async function orFetch(
  path: string,
  key: string,
  body: unknown,
): Promise<Record<string, unknown>> {
  const response = await fetch(`${OR_BASE}${path}`, {
    method: "POST",
    headers: orHeaders(key),
    body: JSON.stringify(body),
  });
  return readUpstream(response);
}

export async function orGet(path: string, key: string): Promise<Record<string, unknown>> {
  const response = await fetch(`${OR_BASE}${path}`, { headers: orHeaders(key) });
  return readUpstream(response);
}

export interface VideoState {
  state: string;
  providerUrls: string[];
  providerUrlsExpireAt: number | null;
  usage: Record<string, unknown>;
  error: string;
}

export function videoStatus(status: unknown): VideoState {
  const record = asRecord(status);
  const payload = asRecord(record.data);
  const state = String(firstValue(record, ["status"]) ?? payload.status ?? "").toLowerCase();

  const raw = firstValue(record, ["urls"]) ?? payload.urls;
  const providerUrls = (Array.isArray(raw) ? raw : [])
    .map((entry) =>
      typeof entry === "string"
        ? entry
        : firstValue(asRecord(entry), ["url", "video_url"]),
    )
    .filter((url): url is string => typeof url === "string" && /^https:\/\//i.test(url));

  const expiry = Number(firstValue(record, ["expires_at"]) ?? payload.expires_at);
  const usage = asRecord(firstValue(record, ["usage"]) ?? payload.usage);
  const errorValue = firstValue(record, ["error", "message"]) ?? payload.error ?? payload.message;

  return {
    state,
    providerUrls,
    providerUrlsExpireAt: Number.isFinite(expiry) && expiry > 0 ? expiry : null,
    usage,
    error:
      typeof errorValue === "string"
        ? errorValue
        : errorValue
          ? JSON.stringify(errorValue)
          : "",
  };
}

export function isCompleted(state: string): boolean {
  return state === "completed" || state === "success";
}

export function isFailed(state: string): boolean {
  return ["failed", "cancelled", "canceled", "error", "expired", "nsfw"].includes(state);
}

export function usageCostUsd(usage: Record<string, unknown>): number | undefined {
  const value = Number(usage.cost);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function contentUrls(requestId: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => `${CONTENT_PREFIX}${requestId}/${index}`);
}

/* -------------------------------- shaping -------------------------------- */

export function canAccessJob(job: JobRecord | null, user: { uid: string; role: string }): boolean {
  if (!job) return false;
  if (user.role === "admin") return true;
  return job.ownerId === user.uid;
}

/** What the studio is allowed to see. Never owner ids or provider secrets. */
export function jobView(job: JobRecord): Record<string, unknown> {
  const out: Record<string, unknown> = {
    requestId: job.requestId,
    status: job.status,
    recoverable: job.provider === "openrouter" && Boolean(job.providerJobId),
  };
  if (job.surface) out.kind = job.surface;
  if (job.urls?.length) out.urls = job.urls;
  if (job.error) out.error = job.error;
  if (job.providerJobId) out.providerJobId = job.providerJobId;
  if (typeof job.costUsd === "number") out.costUsd = job.costUsd;
  if (typeof job.chargedCents === "number") out.chargedCents = job.chargedCents;
  if (job.usage && Object.keys(job.usage).length) out.usage = job.usage;
  if (job.model) out.model = job.model;
  if (job.providerModel) out.providerModel = job.providerModel;
  if (job.prompt) out.prompt = job.prompt;
  if (job.attachments) out.attachments = job.attachments;
  if (job.createdAt) out.createdAt = job.createdAt;
  if (job.finishedAt) out.finishedAt = job.finishedAt;
  return out;
}

export type { JobRecord, JobSource };
