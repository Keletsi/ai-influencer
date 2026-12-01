/**
 * Studio generation back end.
 *
 * POST /api/generate starts a job and returns a requestId immediately — the
 * runner below calls the provider in the background, so a 10–30s Seedance
 * call never holds the HTTP request open. GET /api/generate/status polls it,
 * and /api/generate/content serves the finished bytes same-origin so the
 * browser gets real files instead of CDN hostnames it may not be able to
 * reach.
 *
 * Jobs are persisted to .uploads/jobs.json so a result that completed
 * before a server restart still has its record.
 */
import fs from "fs";
import path from "path";
import crypto from "crypto";
import express from "express";

import { buildVideoRequest, summarizeMedia } from "./video-body.js";
import { withStoryboardFallback } from "./video-fallback.js";
import { PricingError, estimateModelCostCents, usdToZarCents } from "./model-prices.js";
import { refundCredits, reserveCredits, settleCredits } from "./credits.js";
import { getFirestore } from "./firebase.js";
import { keyFingerprint, refreshEnvFile } from "./provider-key.js";

const MAX_JOBS = 200;
const POLL_SLEEP_MS = 4000;
const JOB_TIMEOUT_MS = 20 * 60_000;

const OR_BASE = "https://openrouter.ai/api/v1";

/* ------------------------------- helpers ------------------------------- */

function headerGet(req, names) {
  for (const name of names) {
    const value = req?.headers?.[name];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (Array.isArray(value) && value[0]) return String(value[0]).trim();
  }
  return null;
}

function first(obj, keys) {
  for (const key of keys) if (obj?.[key]) return obj[key];
  return null;
}

function asRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value
    : {};
}

class ProviderError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = "ProviderError";
    this.status = status;
  }
}

/** Turns a provider status into something a visitor can act on, keeping the
    provider's own words so a billing or key problem is never hidden. */
function describeProviderError(status, message, provider = "OpenRouter", creds = null) {
  const clean = typeof message === "string" ? message.trim() : "";
  /* The provider's own sentence is quoted verbatim; only add a full stop when
     it does not already end in punctuation, so “expired.” never doubles up. */
  const detail = clean
    ? ` ${provider} said: “${clean}”${/[.!?]$/.test(clean) ? "" : "."}`
    : "";
  if (status === 401 || status === 403) {
    if (creds?.source === "byok") {
      return `${provider} rejected the key saved in this browser — it may be expired, invalid, or lack access. Update it in Providers.${detail}`;
    }
    const shown = keyFingerprint(creds?.key);
    const label = shown ? ` (${shown})` : "";
    return `${provider} rejected the server key${label} — it may be expired, invalid, or lack access. The administrator must update the provider key in .env.${detail}`;
  }
  if (status === 402) {
    return `${provider} has insufficient credits. Add credits to your ${provider} account, then try again.${detail}`;
  }
  if (status === 429) {
    return `${provider} is rate limiting this key. Wait a moment and retry.${detail}`;
  }
  if (status === 404) {
    return `${provider} could not find that model or job. It may be unavailable on your account.${detail}`;
  }
  if (status === 400) {
    return `${provider} rejected the request — check the prompt, duration, resolution and attached media.${detail}`;
  }
  return `${provider} request failed (${status}).${detail}`;
}

const EXT_MIME = {
  mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", avi: "video/x-msvideo",
  mkv: "video/x-matroska", wmv: "video/x-ms-wmv", flv: "video/x-flv",
  mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", flac: "audio/flac", m4a: "audio/mp4",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif",
  bmp: "image/bmp", svg: "image/svg+xml", avif: "image/avif", heic: "image/heic",
  txt: "text/plain", json: "application/json", pdf: "application/pdf",
};

function extFor(name) {
  const m = /\.([a-z0-9]{1,4})$/i.exec(String(name ?? ""));
  return m ? m[1].toLowerCase() : "";
}

function mimeFor(name) {
  return EXT_MIME[extFor(name)] ?? "application/octet-stream";
}

/* ----------------------------- shared media ----------------------------- */

/** Relative uploads are served by the same server, so a data URI is what
    the provider can consume without a second origin. */
export function urlToDataUri(url) {
  if (typeof url !== "string" || !url) throw new ProviderError("Empty media url");
  if (url.startsWith("data:")) return url;
  if (url.startsWith("/api/generate/content/")) {
    /* An image picked from run history is still a local file. Inline it like an
       upload: the provider cannot fetch our auth-protected content route, and a
       bare relative path is not a valid input image upstream. */
    const [requestId, index] = url.slice("/api/generate/content/".length).split("/");
    const file = findGenerated(requestId, Number(index), url);
    if (!file) {
      throw new ProviderError("That generated image is no longer on this server. Upload the file again.");
    }
    return `data:${mimeFor(file)};base64,${fs.readFileSync(file).toString("base64")}`;
  }
  if (!url.startsWith("/api/uploads/file/")) return url; // pass absolute through
  const name = decodeURIComponent(url.slice("/api/uploads/file/".length)).replace(/^\.\.\//, "");
  const file = findUpload(name);
  if (!file) throw new ProviderError(`Upload not found: ${name}`);
  return `data:${mimeFor(file)};base64,${fs.readFileSync(file).toString("base64")}`;
}

function findUpload(name) {
  const clean = name.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "") || "file";
  for (const dir of [UPLOAD_DIR, path.join(UPLOAD_DIR, "generated")]) {
    const candidate = path.join(dir, clean);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

/** Locate a generated file by the pair that names it. The stored URL is
    `/api/generate/content/<requestId>/<index>`, so its basename is just the
    index — the file on disk is `<requestId>-<index>.<ext>`. Older records may
    still point at a bare filename, which is checked after the canonical name. */
function findGenerated(requestId, index, url) {
  const base = path.basename(String(requestId ?? ""));
  const position = Number(index);
  if (base && Number.isInteger(position) && position >= 0) {
    const stem = `${base}-${position}`;
    for (const ext of ["", ".mp4", ".mov", ".webm", ".png", ".jpg", ".jpeg", ".webp", ".svg"]) {
      const candidate = path.join(GENERATED_DIR, `${stem}${ext}`);
      if (fs.existsSync(candidate)) return candidate;
    }
    try {
      const hit = fs
        .readdirSync(GENERATED_DIR)
        .find((name) => name === stem || name.startsWith(`${stem}.`));
      if (hit) return path.join(GENERATED_DIR, hit);
    } catch {
      /* directory missing until first write */
    }
  }
  const stored = path.basename(String(url ?? ""));
  if (stored && stored !== String(position) && stored !== base) {
    const candidate = path.join(GENERATED_DIR, stored);
    if (fs.existsSync(candidate)) return candidate;
    const upload = findUpload(stored);
    if (upload) return upload;
  }
  return null;
}

/** PUBLIC_URL can be edited in .env without a restart, like provider keys. */
function publicOrigin() {
  refreshEnvFile();
  const live = typeof process.env.PUBLIC_URL === "string" ? process.env.PUBLIC_URL.trim() : "";
  return (live || PUBLIC_URL || "").replace(/\/+$/, "");
}

/** Public absolute URL for a clip when PUBLIC_URL is set; else null so the
    caller can decide whether the provider accepts a data URI instead. */
export function publicUrl(url) {
  if (typeof url !== "string") return null;
  if (url.startsWith("/api/uploads/file/")) {
    const name = decodeURIComponent(url.slice("/api/uploads/file/".length));
    const origin = publicOrigin();
    return origin ? `${origin}/api/uploads/file/${encodeURIComponent(name)}` : null;
  }
  if (url.startsWith("/api/generate/content/")) {
    /* Our own content route needs a session, so OpenRouter cannot fetch it.
       Hand back the signed storage URL the provider gave us for that output. */
    const [requestId, index] = url.slice("/api/generate/content/".length).split("/");
    const job = jobs.get(requestId);
    const signed = job?.providerUrls?.[Number(index)];
    const expiresAt = Number(job?.providerUrlsExpireAt);
    const expired = Number.isFinite(expiresAt) && expiresAt > 0 && Date.now() / 1000 >= expiresAt;
    if (typeof signed === "string" && signed && !expired) return signed;
    return null;
  }
  if (url.startsWith("data:")) return null;
  return url; // absolute http(s) the user pasted or a tunnel handed us
}

function mediaOf(plane, role) {
  return (plane.media?.[role] ?? []).map((item) => item.url);
}

/* -------------------------------- jobs -------------------------------- */

const jobs = new Map();

export function loadJobs(storeFile) {
  try {
    const raw = fs.readFileSync(storeFile, "utf8");
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return;
    for (const job of list) {
      if (job && typeof job.requestId === "string" && job.status) jobs.set(job.requestId, job);
    }
  } catch {
    /* first run */
  }
}

export function saveJobs(storeFile) {
  const list = [...jobs.values()]
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
    .slice(0, MAX_JOBS)
    .map((job) => ({
      requestId: job.requestId,
      ownerId: job.ownerId ?? null,
      billable: job.billable === true,
      provider: job.provider,
      status: job.status,
      kind: job.kind,
      urls: job.urls ?? [],
      error: job.error,
      providerJobId: job.providerJobId,
      costUsd: job.costUsd,
      chargedCents: job.chargedCents,
      usage: job.usage,
      providerUrls: job.providerUrls ?? [],
      providerUrlsExpireAt: job.providerUrlsExpireAt ?? null,
      model: job.plane?.model?.id ?? job.model,
      providerModel: job.plane?.model?.providerModel ?? job.providerModel,
      prompt: job.plane?.prompt ?? job.prompt,
      attachments: job.attachments ?? (job.plane ? summarizeMedia(job.plane.media) : undefined),
      createdAt: job.createdAt,
      finishedAt: job.finishedAt,
    }));
  try {
    fs.writeFileSync(storeFile, JSON.stringify(list, null, 2));
  } catch (error) {
    console.error("[Studio] Could not save jobs:", error.message);
  }
}

function setJob(job) {
  jobs.set(job.requestId, job);
  saveJobs(JOB_STORE);
}

function updateJob(requestId, patch) {
  const job = jobs.get(requestId);
  if (job) {
    Object.assign(job, patch);
    saveJobs(JOB_STORE);
  }
}

/** Server-owned job access: admins can inspect all runs; users only their own. */
export function canAccessJob(job, user) {
  if (!job || typeof user?.uid !== "string" || !user.uid) return false;
  if (user.role === "admin") return true;
  return typeof job.ownerId === "string" && job.ownerId === user.uid;
}

/** The public shape of a job record — what the studio is allowed to see. */
function jobView(job) {
  if (!job) return null;
  const out = { requestId: job.requestId, status: job.status };
  if (job.kind) out.kind = job.kind;
  if (job.urls?.length) out.urls = job.urls;
  if (job.error) out.error = job.error;
  if (job.providerJobId) out.providerJobId = job.providerJobId;
  if (typeof job.costUsd === "number") out.costUsd = job.costUsd;
  if (typeof job.chargedCents === "number") out.chargedCents = job.chargedCents;
  if (job.usage) out.usage = job.usage;
  const model = job.plane?.model ?? (job.model ? { id: job.model, providerModel: job.providerModel } : null);
  if (model?.id) out.model = model.id;
  if (model?.providerModel) out.providerModel = model.providerModel;
  const prompt = job.plane?.prompt ?? job.prompt;
  if (typeof prompt === "string" && prompt) out.prompt = prompt;
  if (job.attachments) out.attachments = job.attachments;
  if (job.createdAt) out.createdAt = job.createdAt;
  if (job.finishedAt) out.finishedAt = job.finishedAt;
  out.recoverable = job.provider === "openrouter" && Boolean(job.providerJobId);
  return out;
}

let JOB_STORE = "";

/* Server-side view of the studio catalog. The client sends provider,
   providerModel and surface with every plane, so this map is a fallback for
   older clients and the allow-list for the local ids the studio knows. */
const MODEL_MAP = {
  "or-seedance-2-mini": { provider: "openrouter", providerModel: "bytedance/seedance-2.0-mini", surface: "video" },
  "or-seedance-2-fast": { provider: "openrouter", providerModel: "bytedance/seedance-2.0-fast", surface: "video" },
  "or-seedance-2": { provider: "openrouter", providerModel: "bytedance/seedance-2.0", surface: "video" },
  "or-seedance-2-5-flash": { provider: "openrouter", providerModel: "bytedance/seedance-2.5-flash", surface: "video" },
  "or-seedance-2-5": { provider: "openrouter", providerModel: "bytedance/seedance-2.5", surface: "video" },
  "or-veo-3-1-lite": { provider: "openrouter", providerModel: "google/veo-3.1-lite", surface: "video" },
  "or-veo-3-1-fast": { provider: "openrouter", providerModel: "google/veo-3.1-fast", surface: "video" },
  "or-veo-3-1": { provider: "openrouter", providerModel: "google/veo-3.1", surface: "video" },
  "or-gemini-omni-1-2-flash": { provider: "openrouter", providerModel: "google/gemini-omni-1.2-flash", surface: "video" },
  "or-gemini-omni-1-1-flash": { provider: "openrouter", providerModel: "google/gemini-omni-1.1-flash", surface: "video" },
  "or-wan-3-0": { provider: "openrouter", providerModel: "alibaba/wan-3.0", surface: "video" },
  "or-wan-3-0-prime": { provider: "openrouter", providerModel: "alibaba/wan-3.0-prime", surface: "video" },
  "or-happyhorse-1-1": { provider: "openrouter", providerModel: "alibaba/happyhorse-1.1", surface: "video" },
  "or-happyhorse-1-0": { provider: "openrouter", providerModel: "alibaba/happyhorse-1.0", surface: "video" },
  "or-hailuo-3": { provider: "openrouter", providerModel: "minimax/hailuo-3", surface: "video" },
  "or-hailuo-3-max": { provider: "openrouter", providerModel: "minimax/hailuo-3-max", surface: "video" },
  "or-hailuo-2-3": { provider: "openrouter", providerModel: "minimax/hailuo-2.3", surface: "video" },
  "or-grok-video-1-5-lite": { provider: "openrouter", providerModel: "x-ai/grok-imagine-video-1.5-lite", surface: "video" },
  "or-grok-video-1-5": { provider: "openrouter", providerModel: "x-ai/grok-imagine-video-1.5", surface: "video" },
  "or-grok-video": { provider: "openrouter", providerModel: "x-ai/grok-imagine-video", surface: "video" },
  "or-runway-gen-4-5": { provider: "openrouter", providerModel: "runway/gen-4.5", surface: "video" },
  "or-runway-aleph-2": { provider: "openrouter", providerModel: "runway/aleph-2", surface: "video" },
  "or-flux-3-video": { provider: "openrouter", providerModel: "black-forest-labs/flux-3-video", surface: "video" },
  "or-flux-video-edit": { provider: "openrouter", providerModel: "black-forest-labs/flux-video-edit", surface: "video" },
  "or-flux-video-upscale": { provider: "openrouter", providerModel: "black-forest-labs/flux-video-upscale", surface: "video" },
  "or-mischief-1": { provider: "openrouter", providerModel: "tbc/mischief-1", surface: "video" },
  "or-heygen-video-1": { provider: "openrouter", providerModel: "heygen/heygen-video-1", surface: "video" },
  "or-heygen-avatar-6-turbo": { provider: "openrouter", providerModel: "heygen/heygen-avatar-6-turbo", surface: "video" },
  "or-heygen-avatar-6": { provider: "openrouter", providerModel: "heygen/heygen-avatar-6", surface: "video" },
  "or-heygen-avatar-iv": { provider: "openrouter", providerModel: "heygen/avatar-iv", surface: "video" },
  "or-nano-banana-2-1": { provider: "openrouter", providerModel: "google/gemini-nano-banana-2.1", surface: "image" },
  "or-gemini-3-1-flash-lite-image": { provider: "openrouter", providerModel: "google/gemini-3.1-flash-lite-image", surface: "image" },
  "or-gemini-3-1-flash-image": { provider: "openrouter", providerModel: "google/gemini-3.1-flash-image", surface: "image" },
  "or-gemini-3-pro-image": { provider: "openrouter", providerModel: "google/gemini-3-pro-image", surface: "image" },
  "or-gemini-2-5-flash-image": { provider: "openrouter", providerModel: "google/gemini-2.5-flash-image", surface: "image" },
  "or-gpt-5-image-mini": { provider: "openrouter", providerModel: "openai/gpt-5-image-mini", surface: "image" },
  "or-gpt-5-image": { provider: "openrouter", providerModel: "openai/gpt-5-image", surface: "image" },
  "or-gpt-5-4-image-2": { provider: "openrouter", providerModel: "openai/gpt-5.4-image-2", surface: "image" },
  "or-seedream-5-5": { provider: "openrouter", providerModel: "bytedance-seed/seedream-5-5", surface: "image" },
  "or-seedream-5-0-lite": { provider: "openrouter", providerModel: "bytedance-seed/seedream-5-0-lite", surface: "image" },
};

/* ------------------------------- validation ----------------------------- */

const PROVIDERS = new Set(["openrouter"]);
const UPSTREAM_ID = /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/i;

/** The client sends the upstream id with every plane, so the server accepts a
    model it does not have in its own map as long as the pair is well-formed.
    That keeps the catalog in one place instead of two. */
function declaredModel(plane) {
  const provider = typeof plane.provider === "string" ? plane.provider : "";
  const providerModel = typeof plane.providerModel === "string" ? plane.providerModel : "";
  if (!PROVIDERS.has(provider) || !UPSTREAM_ID.test(providerModel)) return null;
  return {
    provider,
    providerModel,
    surface: plane.surface === "image" ? "image" : "video",
  };
}

/** Models that cannot run without a source clip. The studio blocks these too;
    this guard keeps a stale client from paying for a guaranteed rejection. */
const REQUIRES_VIDEO = new Map([
  ["black-forest-labs/flux-video-edit", "FLUX Video Edit"],
  ["black-forest-labs/flux-video-upscale", "FLUX Video Upscale"],
  ["runway/aleph-2", "Runway Aleph 2"],
]);

export function validateRequiredMedia(model, media, publicOriginValue = publicOrigin()) {
  const label = REQUIRES_VIDEO.get(model?.providerModel);
  if (!label) return;
  const clips = Array.isArray(media?.video) ? media.video : [];
  if (!clips.length) {
    throw new ProviderError(
      `${label} needs a source clip. Attach a video in the composer, then generate again.`,
      400,
    );
  }
  /* Clip editors consume the actual pixels, so the storyboard fallback used by
     generation models cannot substitute. An upload needs PUBLIC_URL; a
     generated clip is resolved against OpenRouter's signed link at run time. */
  const unresolved = clips.some((item) => {
    const value = item?.url;
    if (typeof value !== "string" || !value.startsWith("/api/")) return false;
    if (value.startsWith("/api/generate/content/")) return false;
    return !publicOriginValue;
  });
  if (unresolved) {
    throw new ProviderError(
      `${label} needs OpenRouter to fetch the source clip from a public HTTPS URL. ` +
        "Set PUBLIC_URL to your deployed origin or attach the clip by absolute https URL.",
      400,
    );
  }
}

function validatePlane(body) {
  const plane = asRecord(body);
  const entry = declaredModel(plane) ?? MODEL_MAP[plane.model];
  if (!entry) throw new ProviderError(`Unknown model: ${String(plane.model)}`, 400);
  const provider = entry.provider;

  /* Settings are validated client-side against the real catalog. Copy them
     verbatim; only the enum/range duration needs coercion so a client that
     stores duration as a string still sends an integer. */
  const settings = { ...asRecord(plane.settings) };
  if (settings.duration !== undefined && settings.duration !== null && settings.duration !== "") {
    const seconds = Number(settings.duration);
    if (Number.isFinite(seconds)) settings.duration = seconds;
    else delete settings.duration;
  }

  const media = {};
  for (const [role, list] of Object.entries(asRecord(plane.media))) {
    if (Array.isArray(list)) {
      const clean = list.filter((item) => typeof asRecord(item).url === "string");
      if (clean.length) media[role] = clean;
    }
  }
  const model = { ...entry, id: String(plane.model ?? entry.providerModel) };
  validateRequiredMedia(model, media);
  return {
    model,
    provider,
    prompt: typeof plane.prompt?.text === "string" ? plane.prompt.text.trim() : "",
    media,
    settings,
  };
}

export function resolveCredentials(provider, req, user = req?.user) {
  /* Pick up a key rotated in .env without requiring a process restart. */
  refreshEnvFile();
  const allowByok = user?.role === "admin";
  const key =
    (allowByok ? headerGet(req, ["x-openrouter-key"]) : null) ||
    process.env.OPENROUTER_API_KEY ||
    null;
  if (!key) {
    throw new ProviderError(
      "The server OpenRouter key is missing. Ask the administrator to set OPENROUTER_API_KEY in .env.",
    );
  }
  return { key, source: allowByok && headerGet(req, ["x-openrouter-key"]) ? "byok" : "server" };
}

/** Server-key runs spend the tester's rand balance. Only the configured admin
 *  may use a browser key (BYOK), and the admin is unlimited. */
export function generationCostCents(plane, _creds, user) {
  if (user?.role === "admin") return 0;
  return estimateModelCostCents(plane.model.providerModel, plane.settings, {
    surface: plane.model.surface,
  });
}

/* ------------------------------ media files ------------------------------ */

/** The server has fetched the bytes upstream — store them same-origin so
    the studio gets real URLs without leaving the app's origin. */
async function downloadToFiles(requestId, items) {
  const urls = [];
  let index = 0;
  for (const item of items) {
    let buf = item.buf;
    if (!buf) {
      const response = await fetch(item.url, item.headers ? { headers: item.headers } : undefined);
      if (!response.ok) throw new ProviderError(`Upstream download failed (${response.status})`);
      buf = Buffer.from(await response.arrayBuffer());
    }
    const name = `${requestId}-${index++}${item.ext ?? ""}`;
    fs.writeFileSync(path.join(GENERATED_DIR, name), buf);
    urls.push(`/api/generate/content/${requestId}/${index - 1}`);
  }
  return urls;
}

function requirePublicUrl(url, message) {
  const resolved = publicUrl(url);
  if (!resolved) throw new ProviderError(message);
  return resolved;
}

/* -------------------------------- OpenRouter ------------------------------ */

function orAuthHeaders(creds) {
  const headers = { "Content-Type": "application/json" };
  if (creds.key) headers.Authorization = `Bearer ${creds.key}`;
  const site = process.env.OPENROUTER_SITE_URL;
  if (site) headers["HTTP-Referer"] = site;
  const app = process.env.OPENROUTER_APP_NAME;
  if (app) headers["X-Title"] = app;
  return headers;
}

function orErrorMessage(data) {
  const error = data?.error;
  if (typeof error === "string" && error) return error;
  if (error && typeof error.message === "string" && error.message) return error.message;
  if (typeof data?.message === "string" && data.message) return data.message;
  return "";
}

async function orFetch(path, creds, body) {
  const response = await fetch(`${OR_BASE}${path}`, {
    method: "POST",
    headers: orAuthHeaders(creds),
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ProviderError(
      describeProviderError(response.status, orErrorMessage(data), "OpenRouter", creds),
      response.status || 502,
    );
  }
  return data;
}

async function orGet(path, creds) {
  const response = await fetch(`${OR_BASE}${path}`, { headers: orAuthHeaders(creds) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ProviderError(
      describeProviderError(response.status, orErrorMessage(data), "OpenRouter", creds),
      response.status || 502,
    );
  }
  return data;
}

/** The video's downloadable outputs. Signed URLs are preferred (no auth, but
    they expire); the content endpoint is the permanent fallback. */
function videoOutputFiles(status, id, creds) {
  const payload = asRecord(status.data) ?? {};
  const signed = first(status, ["urls"]) ?? payload.urls ?? [];
  const files = [];
  for (const entry of Array.isArray(signed) ? signed : []) {
    const url = typeof entry === "string" ? entry : first(asRecord(entry), ["url", "video_url"]);
    if (typeof url === "string" && url) files.push({ url, ext: url.includes(".mov") ? ".mov" : ".mp4" });
  }
  if (files.length === 0) {
    files.push({
      url: `${OR_BASE}/videos/${encodeURIComponent(id)}/content`,
      headers: orAuthHeaders(creds),
      ext: ".mp4",
    });
  }
  return files;
}

function usageCostUsd(usage) {
  const value = Number(usage?.cost);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** Signed OpenRouter output links are public HTTPS URLs until `expires_at`.
    Keep them so a freshly generated clip can be fed back into an edit without
    the app needing PUBLIC_URL. Absent links are simply omitted. */
function signedProviderUrls(status, payload) {
  const raw = first(status, ["urls"]) ?? payload?.urls;
  const providerUrls = Array.isArray(raw)
    ? raw.filter((url) => typeof url === "string" && /^https:\/\//i.test(url))
    : [];
  const expiry = Number(first(status, ["expires_at"]) ?? payload?.expires_at);
  return {
    providerUrls,
    providerUrlsExpireAt: Number.isFinite(expiry) && expiry > 0 ? expiry : null,
  };
}

/** A completed run can outlive the poll that first saw it — a timeout, a
    restart, or a delivery that failed after the render finished. The provider
    job id is the durable handle: ask OpenRouter again, pull the bytes down,
    and turn the job back into a deliverable. */
async function recoverOpenRouterJob(job, creds) {
  if (job.provider !== "openrouter") {
    throw new ProviderError("Only OpenRouter runs can be recovered", 400);
  }
  if (!job.providerJobId) {
    throw new ProviderError("This run has no provider job id to recover", 404);
  }
  /* Already on disk: healing the record is enough, and no provider call is
     needed. This also makes recovery safe to press twice. */
  const urls = job.urls ?? [];
  if (urls.length > 0 && urls.every((url, index) => findGenerated(job.requestId, index, url))) {
    if (job.status !== "completed" || job.error) {
      updateJob(job.requestId, { status: "completed", error: undefined, finishedAt: job.finishedAt ?? Date.now() });
    }
    return { state: "completed", recovered: true, urls, job };
  }
  const id = job.providerJobId;
  const status = await orGet(`/videos/${encodeURIComponent(id)}`, creds);
  const payload = asRecord(status.data) ?? {};
  const state = String(first(status, ["status"]) ?? payload.status ?? "").toLowerCase();
  if (state !== "completed" && state !== "success") {
    return { state, recovered: false, job };
  }

  let downloaded = [];
  try {
    downloaded = await downloadToFiles(job.requestId, videoOutputFiles(status, id, creds));
  } catch (error) {
    /* A signed URL that expired mid-recovery still has the content endpoint
       behind it; try that once before giving up. */
    const fallback = [
      {
        url: `${OR_BASE}/videos/${encodeURIComponent(id)}/content`,
        headers: orAuthHeaders(creds),
        ext: ".mp4",
      },
    ];
    downloaded = await downloadToFiles(job.requestId, fallback);
  }
  if (!downloaded.length) throw new ProviderError("OpenRouter returned no video");

  const usage = asRecord(first(status, ["usage"]) ?? payload.usage);
  updateJob(job.requestId, {
    status: "completed",
    kind: "video",
    urls: downloaded,
    error: undefined,
    providerJobId: id,
    costUsd: usageCostUsd(usage) ?? job.costUsd,
    usage: Object.keys(usage).length ? usage : job.usage,
    ...signedProviderUrls(status, payload),
    finishedAt: Date.now(),
  });
  return { state, recovered: true, urls: downloaded, job };
}

/** Resolve a clip URL into something OpenRouter can download. Uploaded clips
    use PUBLIC_URL; a generated clip uses the signed storage link, which may
    only appear after the job completed, so ask the provider again and cache it. */
async function resolveClipUrl(url, creds) {
  const direct = publicUrl(url);
  if (direct) return direct;
  const prefix = "/api/generate/content/";
  if (!url.startsWith(prefix)) return null;
  const [requestId, index] = url.slice(prefix.length).split("/");
  const job = jobs.get(requestId);
  if (!job || job.provider !== "openrouter" || !job.providerJobId) return null;
  try {
    const status = await orGet(`/videos/${encodeURIComponent(job.providerJobId)}`, creds);
    const payload = asRecord(status.data) ?? {};
    const signed = signedProviderUrls(status, payload);
    if (signed.providerUrls.length) updateJob(requestId, signed);
    const candidate = signed.providerUrls[Number(index)];
    const expiresAt = Number(signed.providerUrlsExpireAt);
    const expired = Number.isFinite(expiresAt) && expiresAt > 0 && Date.now() / 1000 >= expiresAt;
    return typeof candidate === "string" && candidate && !expired ? candidate : null;
  } catch {
    return null;
  }
}

async function orRunVideo({ model, prompt, media, settings }, creds, requestId) {
  /* A local clip needs a public origin. Without one, keep the OpenRouter path
     alive by sending sampled key frames instead of failing the run. Absolute
     URLs and PUBLIC_URL behaviour are unchanged. */
  let prepared;
  try {
    /* Edit/upscale models need the actual pixels of the whole clip, so only
       generation-from-reference models get the storyboard approximation. */
    const supportsStoryboard = !/flux-video-(?:edit|upscale)/i.test(model.providerModel || model.id || "");
    prepared = supportsStoryboard
      ? await withStoryboardFallback(
          { prompt, media, settings },
          {
            publicUrl: publicOrigin(),
            findUpload,
            workDir: path.join(UPLOAD_DIR, "storyboards", requestId),
          },
        )
      : { prompt, media, settings, fallback: false };
  } catch (error) {
    throw new ProviderError(
      `The local video could not be prepared for OpenRouter: ${error?.message || error}. ` +
        "Set PUBLIC_URL for exact video transfer, or install ffmpeg for the key-frame fallback.",
    );
  }
  if (prepared.fallback) {
    console.log(`[OpenRouter] ${requestId}: no PUBLIC_URL; sent ${prepared.frames} storyboard frames`);
  }

  /* A clip editor needs a provider-fetchable URL. Resolve generated clips to
     OpenRouter's signed link before the body is built. */
  const resolvedMedia = { ...prepared.media };
  if (Array.isArray(resolvedMedia.video) && resolvedMedia.video.length) {
    resolvedMedia.video = await Promise.all(
      resolvedMedia.video.map(async (item) => {
        const absolute = await resolveClipUrl(item.url, creds);
        if (!absolute) {
          throw new ProviderError(
            "OpenRouter needs the source clip as a public HTTPS URL. Set PUBLIC_URL, " +
              "paste an absolute clip URL, or generate the clip again so a fresh provider link exists.",
          );
        }
        return { ...item, url: absolute };
      }),
    );
  }

  /* Frames and references are assembled in one pure place so their roles are
     testable; see server/video-body.js. The prompt gains an explicit binding
     sentence for every role that is actually attached. */
  const body = buildVideoRequest(
    { model, prompt: prepared.prompt, media: resolvedMedia, settings: prepared.settings },
    urlToDataUri,
    (url) =>
      requirePublicUrl(
        url,
        "OpenRouter video references require a public HTTPS URL — set PUBLIC_URL or use an absolute URL.",
      ),
  );

  const submit = await orFetch("/videos", creds, body);
  const id =
    first(submit, ["id", "request_id"]) ??
    first(asRecord(submit.data), ["id", "request_id"]);
  if (typeof id !== "string" || !id) throw new ProviderError("OpenRouter did not return a job id");
  /* Publish the upstream id immediately: a visitor can look the run up at
     OpenRouter while it is still rendering, not only after it lands. */
  updateJob(requestId, { providerJobId: id });

  // Poll until terminal. The job record flips to failed so the UI shows why.
  const deadline = Date.now() + JOB_TIMEOUT_MS;
  for (;;) {
    await sleep(POLL_SLEEP_MS, requestId);
    if (Date.now() > deadline) throw new ProviderError("OpenRouter job timed out", 504);
    const status = await orGet(`/videos/${encodeURIComponent(id)}`, creds);
    const payload = asRecord(status.data) ?? {};
    const state = String(first(status, ["status"]) ?? payload.status ?? "").toLowerCase();
    if (state === "completed" || state === "success") {
      /* Signed URLs need no auth and expire; the unsigned ones are permanent
         but need the key. Prefer signed, fall back to the content endpoint. */
      const out = await downloadToFiles(requestId, videoOutputFiles(status, id, creds));
      if (!out.length) throw new ProviderError("OpenRouter returned no video");
      const usage = asRecord(first(status, ["usage"]) ?? payload.usage);
      return {
        kind: "video",
        urls: out,
        providerJobId: id,
        costUsd: usageCostUsd(usage),
        usage,
        ...signedProviderUrls(status, payload),
      };
    }
    if (["failed", "cancelled", "canceled", "error", "expired", "nsfw"].includes(state)) {
      const detail =
        first(status, ["error", "message"]) ??
        payload.error ??
        payload.message ??
        state;
      throw new ProviderError(`OpenRouter job failed: ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
    }
  }
}

async function orRunImage({ model, prompt, media, settings }, creds, requestId) {
  const start = mediaOf(media, "start");
  const reference = mediaOf(media, "reference");
  const inputs = [];
  for (const url of reference) inputs.push({ type: "image_url", image_url: { url: urlToDataUri(url) } });
  for (const url of start) inputs.push({ type: "image_url", image_url: { url: urlToDataUri(url) } });
  const body = {
    model: model.providerModel,
    prompt,
    response_format: "url",
    ...(inputs.length ? { input_references: inputs } : {}),
  };
  if (settings.aspectRatio) body.aspect_ratio = settings.aspectRatio;
  if (settings.resolution) body.resolution = settings.resolution;
  if (settings.outputFormat) body.output_format = settings.outputFormat;

  const data = await orFetch("/images", creds, body);
  const entries = Array.isArray(data.data) ? data.data : [];
  if (!entries.length) throw new ProviderError("OpenRouter returned no images");
  const urls = [];
  const remote = [];
  entries.forEach((entry) => {
    const record = asRecord(entry);
    const b64 = typeof record.b64_json === "string" ? record.b64_json : "";
    if (b64) {
      const mime = record.media_type || mimeFor("image.png");
      const ext = mime === "image/jpeg" ? ".jpg" : mime === "image/webp" ? ".webp" : mime === "image/svg+xml" ? ".svg" : ".png";
      const name = `${requestId}-${urls.length}${ext}`;
      fs.writeFileSync(path.join(GENERATED_DIR, name), Buffer.from(b64, "base64"));
      urls.push(`/api/generate/content/${requestId}/${urls.length}`);
      return;
    }
    const url = typeof record.url === "string" ? record.url : "";
    if (url) remote.push({ url, ext: url.includes(".jpg") || url.includes(".jpeg") ? ".jpg" : url.includes(".webp") ? ".webp" : ".png" });
  });
  if (remote.length) {
    const stored = await downloadToFiles(requestId, remote);
    urls.push(...stored);
  }
  if (!urls.length) throw new ProviderError("OpenRouter returned no decodable images");
  const usage = asRecord(data.usage);
  return {
    kind: "image",
    urls,
    costUsd: typeof usage.cost === "number" ? usage.cost : undefined,
    usage,
  };
}

function sleep(ms, jobKey) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/* ------------------------------ entry points ------------------------------ */

let UPLOAD_DIR = "";
let GENERATED_DIR = "";
let PUBLIC_URL = "";

export function registerGenerationRoutes(
  app,
  { UPLOAD_DIR: uploadDir, GENERATED_DIR: generatedDir, PUBLIC_URL: publicUrl, JOB_STORE: jobStore },
) {
  UPLOAD_DIR = uploadDir;
  GENERATED_DIR = generatedDir;
  PUBLIC_URL = publicUrl;
  JOB_STORE = jobStore;
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  fs.mkdirSync(GENERATED_DIR, { recursive: true });
  loadJobs(JOB_STORE);

  app.get("/api/providers/health", (req, res) => {
    refreshEnvFile();
    const allowByok = req.user?.role === "admin";
    const orKey =
      (allowByok ? headerGet(req, ["x-openrouter-key"]) : null) ||
      process.env.OPENROUTER_API_KEY ||
      null;
    res.json({
      status: "ok",
      service: "motion-studio",
      openrouter: {
        configured: Boolean(orKey),
        source:
          allowByok && headerGet(req, ["x-openrouter-key"])
            ? "byok"
            : orKey
              ? "server"
              : "none",
        keyFingerprint: keyFingerprint(orKey),
      },
      publicUrl: publicOrigin(),
      canHostVideo: Boolean(publicOrigin()),
    });
  });

  app.post("/api/generate", async (req, res) => {
    try {
      const plane = validatePlane(req.body);
      const creds = resolveCredentials(plane.provider, req);
      const requestId = crypto.randomUUID();
      const costCents = generationCostCents(plane, creds, req.user);
      const reservation = await reserveCredits(getFirestore(), {
        userId: req.user.uid,
        requestId,
        amountCents: costCents,
        provider: plane.provider,
        providerModel: plane.model.providerModel,
        kind: plane.model.surface,
        credentialSource: creds.source,
        reason: "AI generation reservation",
        metadata: {
          modelId: plane.model.id,
          duration: plane.settings.duration ?? null,
          resolution: plane.settings.resolution ?? null,
          estimatedCostCents: costCents,
        },
      });
      res.setHeader("X-Credits-Balance-Cents", String(reservation.user.balanceCents));
      const job = {
        requestId,
        ownerId: req.user.uid,
        billable: creds.source === "server" && req.user.role !== "admin",
        provider: plane.provider,
        plane,
        /* Persist what the run was asked to use. Without this a later
           "did it use my reference?" has no answer once the browser clears. */
        prompt: plane.prompt,
        attachments: summarizeMedia(plane.media),
        status: "queued",
        createdAt: Date.now(),
      };
      jobs.set(requestId, job);
      saveJobs(JOB_STORE);
      void runJob(job, creds);
      res.json({
        requestId,
        provider: plane.provider,
        balanceCents: reservation.user.balanceCents,
        reservedCents: reservation.user.reservedCents,
      });
    } catch (error) {
      const status = Number.isInteger(error?.status) ? error.status : 400;
      res.status(status).json({ error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.get("/api/generate/status", (req, res) => {
    const raw = typeof req.query.requestIds === "string" ? req.query.requestIds : "";
    const ids = raw.split(",").map((id) => id.trim()).filter(Boolean);
    if (ids.length === 0) return res.status(400).json({ error: "Missing requestIds" });
    res.json({
      statuses: ids.map((id) => {
        const job = jobs.get(id);
        return canAccessJob(job, req.user)
          ? jobView(job)
          : { requestId: id, status: "unknown" };
      }),
    });
  });

  /* The durable log: every job this server has run, newest first. The studio
     uses it to bring back a result that never reached browser history. */
  app.get("/api/generate/runs", (req, res) => {
    const requested = Number(req.query.limit);
    const limit = Number.isFinite(requested) && requested > 0 ? Math.min(requested, MAX_JOBS) : 50;
    const onlyAvailable = req.query.available === "1";
    const runs = [...jobs.values()]
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
      .filter((job) => canAccessJob(job, req.user))
      .filter((job) => !onlyAvailable || Boolean(findGenerated(job.requestId, 0, job.urls?.[0])))
      .slice(0, limit)
      .map(jobView);
    res.json({ runs });
  });

  app.get("/api/generate/content/:requestId/:index", async (req, res) => {
    const job = jobs.get(req.params.requestId);
    const index = Number(req.params.index);
    if (!canAccessJob(job, req.user) || !Number.isInteger(index) || index < 0) {
      return res.status(404).json({ error: "Not found" });
    }
    let file = findGenerated(job.requestId, index, job.urls?.[index]);

    /* The file is the delivery. If it is missing but the provider job id
       survived, ask OpenRouter for the output again rather than reporting the
       run lost — the render was paid for and is still theirs to download. */
    if (!file && job.provider === "openrouter" && job.providerJobId) {
      try {
        const creds = resolveCredentials(job.provider, req);
        const result = await recoverOpenRouterJob(job, creds);
        if (result.recovered) file = findGenerated(job.requestId, index, job.urls?.[index]);
      } catch (error) {
        console.error(`[Studio] Could not recover ${job.requestId}:`, error.message);
      }
    }

    if (!file) return res.status(404).json({ error: "Content missing" });

    const stat = fs.statSync(file);
    const contentType = mimeFor(file);
    res.setHeader("Content-Type", contentType);
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cache-Control", "private, max-age=3600");

    const range = req.headers.range;
    if (range) {
      const match = /bytes=(\d*)-(\d*)/.exec(range);
      if (match) {
        const start = match[1] ? parseInt(match[1], 10) : 0;
        const end = match[2] ? parseInt(match[2], 10) : stat.size - 1;
        if (start < stat.size && end < stat.size && start <= end) {
          res.status(206);
          res.setHeader("Content-Range", `bytes ${start}-${end}/${stat.size}`);
          res.setHeader("Content-Length", end - start + 1);
          return fs.createReadStream(file, { start, end }).pipe(res);
        }
      }
    }
    res.setHeader("Content-Length", stat.size);
    fs.createReadStream(file).pipe(res);
  });

  /* Explicit recovery for a run whose delivery was reported as failed. */
  app.post("/api/generate/recover/:requestId", async (req, res) => {
    const job = jobs.get(req.params.requestId);
    if (!canAccessJob(job, req.user)) return res.status(404).json({ error: "Unknown run" });
    try {
      const creds = resolveCredentials(job.provider, req);
      const result = await recoverOpenRouterJob(job, creds);
      res.json({ ...result, job: jobView(job) });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const status = error instanceof ProviderError ? error.status : 502;
      res.status(status).json({ error: message, job: jobView(job) });
    }
  });

  /* Accept a clip from the composer: raw bytes, name in the header. */
  app.post("/api/uploads", express.raw({ type: "*/*", limit: "60mb" }), (req, res) => {
    const buf = req.body;
    if (!buf || !buf.length) return res.status(400).json({ error: "Empty upload" });
    const filename = sanitizeFilename(headerGet(req, ["x-filename"]) || "upload.bin");
    const name = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${filename}`;
    fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
    res.json({
      url: `/api/uploads/file/${encodeURIComponent(name)}`,
      publicUrl: publicOrigin()
        ? `${publicOrigin()}/api/uploads/file/${encodeURIComponent(name)}`
        : null,
    });
  });

  app.get("/api/uploads/file/:name", (req, res) => {
    const file = findUpload(req.params.name);
    if (!file) return res.status(404).json({ error: "Not found" });
    const stat = fs.statSync(file);
    const contentType = mimeFor(file);
    const range = req.headers.range;
    if (range) {
      const match = /bytes=(\d*)-(\d*)/.exec(range);
      if (match) {
        const start = match[1] ? parseInt(match[1], 10) : 0;
        const end = match[2] ? parseInt(match[2], 10) : stat.size - 1;
        if (start < stat.size && end < stat.size && start <= end) {
          res.status(206);
          res.setHeader("Content-Range", `bytes ${start}-${end}/${stat.size}`);
          res.setHeader("Content-Length", end - start + 1);
          res.setHeader("Accept-Ranges", "bytes");
          res.setHeader("Content-Type", contentType);
          return fs.createReadStream(file, { start, end }).pipe(res);
        }
      }
    }
    res.setHeader("Content-Type", contentType);
    res.setHeader("Content-Length", stat.size);
    res.setHeader("Accept-Ranges", "bytes");
    fs.createReadStream(file).pipe(res);
  });
}

function sanitizeFilename(raw) {
  const base = String(raw).replace(/[\\/:*?"<>|]/g, "_").split(/[\\/]/).pop() || "file";
  const cleaned = base.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^\.+/, "");
  return cleaned.slice(0, 180) || "file";
}

async function runJob(job, creds) {
  updateJob(job.requestId, { status: "running" });
  try {
    const result = await orRunVideoOrImage(job.plane, creds, job.requestId);
    const actualCostCents =
      job.billable && Number.isFinite(result.costUsd) && result.costUsd >= 0
        ? usdToZarCents(result.costUsd)
        : undefined;
    try {
      await settleCredits(getFirestore(), {
        userId: job.ownerId,
        requestId: job.requestId,
        costCents: actualCostCents,
        reason: "AI generation completed",
        metadata: { providerJobId: result.providerJobId ?? null },
      });
    } catch (creditError) {
      console.error(`[Credits] Could not settle ${job.requestId}:`, creditError.message);
    }
    updateJob(job.requestId, {
      status: "completed",
      kind: result.kind,
      urls: result.urls,
      providerJobId: result.providerJobId,
      costUsd: result.costUsd,
      chargedCents: actualCostCents,
      usage: result.usage,
      providerUrls: result.providerUrls,
      providerUrlsExpireAt: result.providerUrlsExpireAt,
      finishedAt: Date.now(),
    });
  } catch (error) {
    const message = error instanceof ProviderError ? error.message : error instanceof Error ? error.message : String(error);
    try {
      await refundCredits(getFirestore(), {
        userId: job.ownerId,
        requestId: job.requestId,
        reason: message.slice(0, 1000),
      });
    } catch (creditError) {
      console.error(`[Credits] Could not refund ${job.requestId}:`, creditError.message);
    }
    updateJob(job.requestId, { status: "failed", error: message, finishedAt: Date.now() });
  }
}

async function orRunVideoOrImage(plane, creds, requestId) {
  if (plane.model.surface === "image") return orRunImage(plane, creds, requestId);
  return orRunVideo(plane, creds, requestId);
}

/* The server records only what the provider needs to hear; the client's
   parseSettings already validated settings against the real catalog. */
export function isKnownModel(id) {
  return Boolean(MODEL_MAP[id]);
}
