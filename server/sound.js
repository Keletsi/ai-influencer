/**
 * Sound Studio backend.
 *
 * Additive by design: this router is registered alongside the existing
 * generation routes and never rewrites them. Vision + planning go through the
 * same OpenRouter API the studio already uses, with admin-only BYOK headers
 * forwarded from the browser. Testers always spend the server key. When a free model is unavailable, the endpoints fall back
 * to deterministic heuristics so the UI never dead-ends.
 */
import express from "express";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import { refreshEnvFile } from "./provider-key.js";

const runFile = promisify(execFile);
const OR_BASE = "https://openrouter.ai/api/v1";

const PLACEHOLDERS = ["your_openrouter_api_key_here", "your_api_key", "sk-or-v1-"];

const DEFAULT_VISION_MODELS = [
  "nvidia/nemotron-3.5-super-vl:free",
  "nvidia/nemotron-3.5-lightning:free",
  "recursive/flint-v1.0:free",
];
const DEFAULT_PLAN_MODELS = [
  "nvidia/nemotron-3.5-lightning:free",
  "recursive/flint-v1.0:free",
];

function sanitizeKey(raw) {
  if (typeof raw !== "string") return null;
  const key = raw.trim().replace(/^["']|["']$/g, "").trim();
  if (!key || PLACEHOLDERS.includes(key)) return null;
  return key;
}

function readKey(req) {
  refreshEnvFile();
  const allowByok = req?.user?.role === "admin";
  const fromHeader = allowByok ? sanitizeKey(req?.headers?.["x-openrouter-key"]) : null;
  if (fromHeader) return { key: fromHeader, source: "byok" };
  const fromEnv = sanitizeKey(process.env.OPENROUTER_API_KEY);
  if (fromEnv) return { key: fromEnv, source: "server" };
  return { key: null, source: "none" };
}

function modelList(envName, defaults) {
  const raw = process.env[envName];
  if (!raw) return defaults;
  const list = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length ? list : defaults;
}

/** Sound planning defaults to free models. Testers must not be able to spend
 *  the operator's server key on an unpriced paid chat model. */
function paidServerModelsBlocked(req, models) {
  return req?.user?.role !== "admin" && models.some((model) => !model.endsWith(":free"));
}

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** Pull the last balanced JSON object out of a chatty model response. */
export function extractJson(text) {
  if (typeof text !== "string") return null;
  const cleaned = text
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();
  const matches = cleaned.match(/\{[\s\S]*\}/g) || [];
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    try {
      return JSON.parse(matches[i]);
    } catch {
      /* keep trying earlier objects */
    }
  }
  return null;
}

async function orChat(key, model, messages, maxTokens) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120_000);
  try {
    const response = await fetch(`${OR_BASE}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        "HTTP-Referer": process.env.OPENROUTER_SITE_URL || "https://localhost",
        "X-Title": process.env.OPENROUTER_APP_NAME || "Sound Studio",
      },
      body: JSON.stringify({
        model,
        messages,
        max_tokens: maxTokens,
        temperature: 0.4,
      }),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = data?.error?.message || `OpenRouter returned ${response.status}`;
      return { ok: false, status: response.status, error: message };
    }
    const choice = (data.choices || [])[0] || {};
    const message = choice.message || {};
    const content =
      (typeof message.content === "string" && message.content.trim()) ||
      (typeof message.reasoning === "string" && message.reasoning.trim()) ||
      "";
    if (!content) return { ok: false, status: 502, error: "Model returned empty content" };
    return { ok: true, content, model };
  } catch (error) {
    const message = error?.name === "AbortError" ? "Model timed out" : error?.message || "Network error";
    return { ok: false, status: 502, error: message };
  } finally {
    clearTimeout(timer);
  }
}

/** Try the free models in order; return the first usable JSON payload. */
async function chatJson(key, models, messages, maxTokens) {
  const errors = [];
  for (const model of models) {
    const result = await orChat(key, model, messages, maxTokens);
    if (!result.ok) {
      errors.push(`${model}: ${result.error}`);
      continue;
    }
    const json = extractJson(result.content);
    if (!json) {
      errors.push(`${model}: no JSON in response`);
      continue;
    }
    return { json, model: result.model };
  }
  return { json: null, model: null, errors };
}

function normalizeScenes(raw, duration, prefix = "s") {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item, i) => {
      if (!item || typeof item !== "object") return null;
      const start = clamp(num(item.start, (i * duration) / Math.max(1, raw.length)), 0, duration);
      const end = clamp(num(item.end, start + duration / Math.max(1, raw.length)), start + 0.5, duration);
      const hotspotRaw = item.hotspot && typeof item.hotspot === "object" ? item.hotspot : null;
      const scene = {
        id: typeof item.id === "string" && item.id ? item.id : `${prefix}${i + 1}`,
        start: Math.round(start * 100) / 100,
        end: Math.round(end * 100) / 100,
        label: typeof item.label === "string" ? item.label.slice(0, 120) : `Scene ${i + 1}`,
        detectedText:
          typeof item.detectedText === "string" ? item.detectedText.slice(0, 400) : "",
        caption: typeof item.caption === "string" ? item.caption.slice(0, 160) : "",
      };
      if (hotspotRaw) {
        const hx = clamp(num(hotspotRaw.x, 0.5), 0, 1);
        const hy = clamp(num(hotspotRaw.y, 0.5), 0, 1);
        scene.hotspot = {
          x: hx,
          y: hy,
          label: typeof hotspotRaw.label === "string" ? hotspotRaw.label.slice(0, 80) : "",
        };
      }
      return scene;
    })
    .filter(Boolean);
}

/** Deterministic scene split used when no vision model is reachable. */
function heuristicScenes(duration) {
  const count = clamp(Math.ceil(duration / 7), 4, 8);
  const step = duration / count;
  return Array.from({ length: count }, (_, i) => ({
    id: `s${i + 1}`,
    start: Math.round(i * step * 100) / 100,
    end: Math.round((i + 1) * step * 100) / 100,
    label: `Scene ${i + 1}`,
    detectedText: "",
    caption: "",
  }));
}

function heuristicBeats(scenes) {
  return scenes.map((scene) => ({
    sceneId: scene.id,
    start: scene.start,
    end: scene.end,
    caption: scene.caption || scene.label,
    voText: scene.detectedText || scene.label,
    musicMood: "confident corporate",
  }));
}

const ANALYZE_SYSTEM = [
  "You are a video scene analyst for a professional ad Studio.",
  "Return ONLY one valid JSON object. No markdown, no commentary, no reasoning.",
  "Shape: {\"scenes\":[{\"id\":\"s1\",\"start\":0,\"end\":5,\"label\":\"short shot description\",\"detectedText\":\"any text visible in the shot\",\"caption\":\"max 6 words\",\"hotspot\":{\"x\":0.5,\"y\":0.5,\"label\":\"optional clickable marker\"}}]}",
  "Use the supplied duration. Do not invent text that is not visible. Keep captions short and brand-safe.",
].join(" ");

const PLAN_SYSTEM = [
  "You are a senior video copywriter and sound designer.",
  "Return ONLY one valid JSON object. No markdown, no commentary, no reasoning.",
  "Shape: {\"title\":\"short project title\",\"beats\":[{\"sceneId\":\"s1\",\"start\":0,\"end\":5,\"caption\":\"max 6 words\",\"voText\":\"max 18 words\",\"musicMood\":\"confident corporate\"}],\"endCard\":{\"headline\":\"...\",\"sub\":\"...\"}}",
  "Use ONLY scene ids supplied by the user. Every beat must have a start and end inside its scene.",
  "Voice must be natural spoken English, no hype, no emojis. Music mood must be a short plain phrase.",
].join(" ");

export function registerSoundRoutes(app, options = {}) {
  const router = express.Router();
  const UPLOAD_ROOT = options.UPLOAD_DIR || path.join(process.cwd(), ".uploads");
  const SOUND_DIR = path.join(UPLOAD_ROOT, "sound");
  fs.mkdirSync(SOUND_DIR, { recursive: true });

  const PYTHON = process.env.SOUND_PYTHON || "py";
  const WORKER = path.join(process.cwd(), "sound_worker", "audio.py");
  const KNOWN_FFMPEG =
    "C:\\Users\\Administrator\\AppData\\Local\\Programs\\Python\\Python314\\Lib\\site-packages\\imageio_ffmpeg\\binaries\\ffmpeg-win-x86_64-v9.0.2.exe";
  const FFMPEG = process.env.SOUND_FFMPEG || (fs.existsSync(KNOWN_FFMPEG) ? KNOWN_FFMPEG : "ffmpeg");

  const newJob = () =>
    crypto.randomUUID ? crypto.randomUUID().replace(/-/g, "").slice(0, 20) : String(Date.now());

  const jobDir = (id) => {
    const dir = path.join(SOUND_DIR, id);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  };

  const publicFile = (job, name) => `/api/sound/content/${job}/${encodeURIComponent(name)}`;

  async function callWorker(mode, payload, dir) {
    const payloadPath = path.join(dir, "payload.json");
    fs.writeFileSync(payloadPath, JSON.stringify(payload));
    const { stdout } = await runFile(PYTHON, [WORKER, mode, payloadPath, dir, FFMPEG], {
      maxBuffer: 16 * 1024 * 1024,
      timeout: 15 * 60 * 1000,
    });
    const lines = String(stdout).trim().split("\n");
    return JSON.parse(lines[lines.length - 1] || "{}");
  }

  function resolveUploadedVideo(videoUrl) {
    const decoded = decodeURIComponent(String(videoUrl || "").split("?")[0]);
    const uploadMarker = "/api/uploads/file/";
    if (decoded.startsWith(uploadMarker)) {
      const file = path.resolve(UPLOAD_ROOT, decoded.slice(uploadMarker.length));
      if (file.startsWith(path.resolve(UPLOAD_ROOT) + path.sep)) return file;
    }
    const soundMarker = "/api/sound/content/";
    if (decoded.startsWith(soundMarker)) {
      const [job, name] = decoded.slice(soundMarker.length).split("/");
      const safeJob = String(job || "").replace(/[^a-zA-Z0-9_-]/g, "");
      const file = path.resolve(SOUND_DIR, safeJob, path.basename(name || ""));
      if (file.startsWith(path.resolve(SOUND_DIR) + path.sep)) return file;
    }
    throw new Error("Unsupported video reference — upload the video first");
  }

  router.post("/analyze", async (req, res) => {
    const frames = Array.isArray(req.body?.frames) ? req.body.frames : [];
    const duration = clamp(num(req.body?.duration, 10), 1, 3600);
    const cleanFrames = frames
      .filter((f) => typeof f === "string" && (f.startsWith("data:image/") || /^https?:\/\//.test(f)))
      .slice(0, 12);
    const { key, source } = readKey(req);
    const models = modelList("SOUND_VISION_MODELS", DEFAULT_VISION_MODELS);

    if (source === "server" && paidServerModelsBlocked(req, models)) {
      return res.status(403).json({
        error: "Paid Sound vision models are not enabled for tester credits yet. Choose a free vision model or ask the admin to run this job.",
      });
    }

    if (!key) {
      return res.json({
        scenes: heuristicScenes(duration),
        fallback: true,
        message: "No OpenRouter key supplied — using an even timeline. Add your key in Providers for scene vision.",
      });
    }

    const content = [
      {
        type: "text",
        text: `${ANALYZE_SYSTEM}\n\nVideo duration: ${duration} seconds. ${cleanFrames.length} evenly sampled frames follow.`,
      },
      ...cleanFrames.map((url) => ({ type: "image_url", image_url: { url } })),
    ];
    const messages = [
      { role: "system", content: ANALYZE_SYSTEM },
      { role: "user", content },
    ];
    const { json, model, errors } = await chatJson(
      key,
      models,
      messages,
      4000,
    );
    const scenes = json ? normalizeScenes(json.scenes ?? json, duration) : [];

    if (!scenes.length) {
      return res.json({
        scenes: heuristicScenes(duration),
        fallback: true,
        model: model || undefined,
        message: errors?.length
          ? `Vision model unavailable (${errors[0]}). Using an even timeline.`
          : "Vision returned no scenes. Using an even timeline.",
      });
    }
    return res.json({ scenes, model: model || undefined, fallback: false });
  });

  router.post("/plan", async (req, res) => {
    const scenes = normalizeScenes(req.body?.scenes, clamp(num(req.body?.duration, 10), 1, 3600));
    const duration = clamp(num(req.body?.duration, 10), 1, 3600);
    const goal = typeof req.body?.goal === "string" ? req.body.goal.slice(0, 600) : "";
    const voice = typeof req.body?.voice === "string" ? req.body.voice : "en-ZA-LukeNeural";
    const { key, source } = readKey(req);
    const models = modelList("SOUND_PLAN_MODELS", DEFAULT_PLAN_MODELS);

    if (source === "server" && paidServerModelsBlocked(req, models)) {
      return res.status(403).json({
        error: "Paid Sound planning models are not enabled for tester credits yet. Choose a free planning model or ask the admin to run this job.",
      });
    }

    if (!key || !scenes.length) {
      return res.json({
        beats: heuristicBeats(scenes.length ? scenes : heuristicScenes(duration)),
        fallback: true,
        message: !key
          ? "No OpenRouter key supplied — using a simple caption plan."
          : "No scenes to plan from.",
      });
    }

    const userText = [
      `Project goal: ${goal || "A polished short promotional video."}`,
      `Voice: ${voice}. Duration: ${duration}s.`,
      "Scenes (JSON):",
      JSON.stringify(scenes.map(({ id, start, end, label, detectedText, caption }) => ({
        id, start, end, label, detectedText, caption,
      }))),
    ].join("\n");

    const { json, model, errors } = await chatJson(
      key,
      models,
      [
        { role: "system", content: PLAN_SYSTEM },
        { role: "user", content: userText },
      ],
      4000,
    );

    const rawBeats = json && Array.isArray(json.beats) ? json.beats : null;
    if (!rawBeats || !rawBeats.length) {
      return res.json({
        beats: heuristicBeats(scenes),
        fallback: true,
        model: model || undefined,
        message: errors?.length
          ? `Planning model unavailable (${errors[0]}). Using a simple caption plan.`
          : "Planner returned no beats.",
      });
    }

    const beats = rawBeats
      .map((item, i) => {
        if (!item || typeof item !== "object") return null;
        const scene =
          scenes.find((s) => s.id === item.sceneId) ||
          scenes[i] ||
          scenes[scenes.length - 1];
        if (!scene) return null;
        const start = clamp(num(item.start, scene.start), scene.start, scene.end);
        const end = clamp(num(item.end, scene.end), start + 0.3, scene.end);
        return {
          sceneId: scene.id,
          start: Math.round(start * 100) / 100,
          end: Math.round(end * 100) / 100,
          caption: String(item.caption ?? scene.caption ?? scene.label).slice(0, 160),
          voText: String(item.voText ?? scene.detectedText ?? scene.label).slice(0, 500),
          musicMood: String(item.musicMood ?? "confident corporate").slice(0, 120),
        };
      })
      .filter(Boolean);

    if (!beats.length) return res.json({ beats: heuristicBeats(scenes), fallback: true });

    return res.json({
      title: typeof json.title === "string" ? json.title.slice(0, 160) : undefined,
      beats,
      endCard:
        json.endCard && typeof json.endCard === "object"
          ? {
              headline: typeof json.endCard.headline === "string" ? json.endCard.headline.slice(0, 160) : "",
              sub: typeof json.endCard.sub === "string" ? json.endCard.sub.slice(0, 200) : "",
            }
          : undefined,
      model: model || undefined,
      fallback: false,
    });
  });

  /* Serve generated clips and the final render. Same-origin, no auth in URLs. */
  router.get("/content/:job/:name", (req, res) => {
    const job = String(req.params.job).replace(/[^a-zA-Z0-9_-]/g, "");
    const name = path.basename(String(req.params.name));
    const file = path.resolve(SOUND_DIR, job, name);
    if (!file.startsWith(path.resolve(SOUND_DIR) + path.sep)) {
      return res.status(400).json({ error: "Invalid asset path" });
    }
    if (!fs.existsSync(file)) return res.status(404).json({ error: "Asset not found" });
    const types = {
      ".mp4": "video/mp4",
      ".wav": "audio/wav",
      ".mp3": "audio/mpeg",
      ".png": "image/png",
    };
    res.setHeader("Content-Type", types[path.extname(name).toLowerCase()] || "application/octet-stream");
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.setHeader("Content-Length", String(fs.statSync(file).size));
    return fs.createReadStream(file).pipe(res);
  });

  /* Free narration. If the worker is missing, the UI gets a clear error. */
  router.post("/tts", async (req, res) => {
    try {
      const lines = Array.isArray(req.body?.lines) ? req.body.lines : [];
      if (!lines.length) return res.status(400).json({ error: "No lines to synthesize" });
      const job = newJob();
      const dir = jobDir(job);
      const voice = typeof req.body?.voice === "string" ? req.body.voice : "en-ZA-LukeNeural";
      const result = await callWorker("tts", { lines, voice }, dir);
      const clips = (result.clips || []).map((clip) => ({
        ...clip,
        url: publicFile(job, clip.file),
      }));
      return res.json({ clips });
    } catch (error) {
      return res.status(502).json({ error: error?.message || "Speech synthesis failed" });
    }
  });

  /* Full render: VO + local music + burned captions, muxed on the server. */
  router.post("/render", async (req, res) => {
    try {
      const videoPath = resolveUploadedVideo(req.body?.videoUrl);
      const job = newJob();
      const dir = jobDir(job);
      const result = await callWorker(
        "render",
        {
          videoPath,
          duration: num(req.body?.duration, 10),
          beats: Array.isArray(req.body?.beats) ? req.body.beats : [],
          scenes: Array.isArray(req.body?.scenes) ? req.body.scenes : [],
          voice: typeof req.body?.voice === "string" ? req.body.voice : "en-ZA-LukeNeural",
          musicMood: typeof req.body?.musicMood === "string" ? req.body.musicMood : "confident corporate",
        },
        dir,
      );
      return res.json({
        url: publicFile(job, result.file || "final.mp4"),
        duration: num(result.duration, num(req.body?.duration, 10)),
      });
    } catch (error) {
      return res.status(502).json({ error: error?.message || "Render failed" });
    }
  });

  app.use("/api/sound", router);
}

export default registerSoundRoutes;
