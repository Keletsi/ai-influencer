/**
 * OpenRouter-only fallback for local video references.
 *
 * OpenRouter cannot fetch `/api/uploads/...` from another machine. When no
 * PUBLIC_URL is configured, sample the uploaded clip into JPEG key frames and
 * attach them as image references. Absolute URLs and every other media role
 * pass through unchanged.
 */
import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";

const runFile = promisify(execFile);
const UPLOAD_MARKER = "/api/uploads/file/";
const KNOWN_FFMPEG =
  "C:\\Users\\Administrator\\AppData\\Local\\Programs\\Python\\Python314\\Lib\\site-packages\\imageio_ffmpeg\\binaries\\ffmpeg-win-x86_64-v9.0.2.exe";

function ffmpegBinary() {
  return (
    process.env.SOUND_FFMPEG ||
    process.env.FFMPEG_PATH ||
    (fs.existsSync(KNOWN_FFMPEG) ? KNOWN_FFMPEG : "ffmpeg")
  );
}

export function needsFrameFallback(media, publicUrl) {
  if (publicUrl) return false;
  return (media?.video ?? []).some(
    (item) => typeof item?.url === "string" && item.url.startsWith(UPLOAD_MARKER),
  );
}

function durationFromLog(text) {
  const match = /Duration:\s*(\d+):(\d+):([\d.]+)/.exec(String(text || ""));
  if (!match) return 0;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

async function videoDuration(file) {
  try {
    const { stderr } = await runFile(
      ffmpegBinary(),
      ["-hide_banner", "-i", file, "-f", "null", "NUL"],
      { timeout: 30_000, maxBuffer: 4 * 1024 * 1024 },
    );
    return durationFromLog(stderr);
  } catch (error) {
    return durationFromLog(error?.stderr || error?.message);
  }
}

async function sampleFrames(file, outDir, count) {
  fs.mkdirSync(outDir, { recursive: true });
  const duration = await videoDuration(file);
  const interval = duration > 0 ? Math.max(duration / count, 0.25) : 2;
  const pattern = path.join(outDir, "frame_%02d.jpg");

  await runFile(
    ffmpegBinary(),
    [
      "-v", "error", "-y", "-i", file,
      "-vf", `fps=1/${interval.toFixed(4)},scale=512:-2`,
      "-frames:v", String(count),
      "-q:v", "4",
      pattern,
    ],
    { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 },
  );

  return fs
    .readdirSync(outDir)
    .filter((name) => /^frame_\d+\.jpg$/i.test(name))
    .sort()
    .slice(0, count)
    .map((name, index) => ({
      id: `storyboard-${index + 1}`,
      role: "reference",
      url: `data:image/jpeg;base64,${fs.readFileSync(path.join(outDir, name)).toString("base64")}`,
    }));
}

/**
 * Replace only local video references with a storyboard. Returns the original
 * plane untouched whenever PUBLIC_URL exists or no local video is attached.
 */
export async function withStoryboardFallback(
  { prompt, media, settings },
  { publicUrl, findUpload, workDir, maxFrames = 6 },
) {
  if (!needsFrameFallback(media, publicUrl)) {
    return { prompt, media, settings, fallback: false };
  }

  const local = (media.video ?? []).filter((item) => item.url?.startsWith(UPLOAD_MARKER));
  const remote = (media.video ?? []).filter((item) => !item.url?.startsWith(UPLOAD_MARKER));
  const reference = [...(media.reference ?? [])];
  const budget = Math.max(2, maxFrames - Math.min(reference.length, maxFrames - 2));
  const perVideo = Math.max(2, Math.floor(budget / Math.max(1, local.length)));
  let added = 0;

  for (let i = 0; i < local.length; i += 1) {
    const item = local[i];
    const name = decodeURIComponent(item.url.slice(UPLOAD_MARKER.length));
    const file = findUpload(name);
    if (!file) throw new Error(`Uploaded video not found: ${name}`);
    const frames = await sampleFrames(file, path.join(workDir, `clip-${i + 1}`), perVideo);
    reference.push(...frames);
    added += frames.length;
  }

  if (!added) throw new Error("No key frames could be sampled from the uploaded video");

  const binding =
    "The attached key frames are a chronological storyboard sampled from the user's driver video. " +
    "Follow their motion, actions, timing and camera progression as closely as possible; " +
    "do not treat them as unrelated still images.";

  return {
    prompt: `${binding}\n\n${prompt}`,
    media: { ...media, video: remote, reference },
    settings,
    fallback: true,
    frames: added,
  };
}
