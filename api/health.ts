import type { VercelRequest, VercelResponse } from "@vercel/node";

/** Value shipped in .env.example - never a working key. */
const PLACEHOLDER_KEYS = ["your_openrouter_api_key_here", "your_api_key", "sk-or-v1-"];

function sanitizeKey(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const key = raw.trim().replace(/^["']|["']$/g, "").trim();
  if (!key) return null;
  if (PLACEHOLDER_KEYS.includes(key)) return null;
  return key;
}

/**
 * GET /api/health
 *
 * Vercel counterpart of the Express liveness route. The studio and motion
 * page ask this before generating so they can tell "no key configured" apart
 * from "the request failed" — without it the deployed app reported the
 * environment key as missing even when it was present and valid.
 *
 * `canHostVideo` is false here: serverless functions have no persistent
 * uploads directory, so motion transfer falls back to sampled frames (the
 * same path the app already uses when PUBLIC_URL is unset).
 */
export default function handler(req: VercelRequest, res: VercelResponse): void {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET");
    res.status(405).json({ error: "Method not allowed." });
    return;
  }
  res.setHeader("Cache-Control", "no-store");

  const header = req.headers["x-openrouter-key"];
  const fromHeader = sanitizeKey(Array.isArray(header) ? header[0] : header);
  const fromEnv = sanitizeKey(process.env.OPENROUTER_API_KEY);
  const source = fromHeader ? "byok" : fromEnv ? "server" : "none";

  res.status(200).json({
    status: "ok",
    service: "ai-influencer",
    mode: "production",
    configured: source !== "none",
    keySource: source,
    publicUrl: null,
    canHostVideo: false,
  });
}
