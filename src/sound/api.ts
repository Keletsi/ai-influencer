/**
 * Client for the Sound Studio backend. All calls are same-origin; the BYOK
 * key travels in headers exactly like the studio's generation calls, never in
 * a URL, log, or persisted project.
 */
import { credentialHeaders } from "../generation/credentials";
import type { Beat, Scene } from "./types";

export interface AnalyzeResult {
  scenes: Scene[];
  model?: string;
  fallback?: boolean;
  message?: string;
}

export interface PlanResult {
  title?: string;
  beats: Beat[];
  endCard?: { headline?: string; sub?: string };
  model?: string;
  fallback?: boolean;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...credentialHeaders(),
    },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message =
      typeof data.error === "string" ? data.error : `Request failed (${response.status})`;
    throw new Error(message);
  }
  return data as T;
}

/** Send sampled frames to the free vision model for scene detection. */
export function analyzeScenes(frames: string[], duration: number): Promise<AnalyzeResult> {
  return post<AnalyzeResult>("/api/sound/analyze", { frames, duration });
}

/** Turn the detected scenes into a timed script/caption plan. */
export function planSound(input: {
  scenes: Array<Pick<Scene, "id" | "start" | "end" | "label" | "detectedText" | "caption">>;
  duration: number;
  goal: string;
  voice: string;
}): Promise<PlanResult> {
  return post<PlanResult>("/api/sound/plan", input);
}

/** Synthesize narration with the free local provider. */
export function synthesizeVoice(lines: Array<{ id: string; text: string; voice?: string }>) {
  return post<{ clips: Array<{ id: string; url: string; duration: number }> }>(
    "/api/sound/tts",
    { lines },
  );
}

/** Mix VO + music + captions onto the uploaded video. */
export function renderSound(input: {
  videoUrl: string;
  duration: number;
  scenes: Scene[];
  beats: Beat[];
  voice: string;
  musicMood: string;
}) {
  return post<{ url: string; duration: number }>("/api/sound/render", input);
}
