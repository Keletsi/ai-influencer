import type { VercelRequest, VercelResponse } from "@vercel/node";

import { keyFingerprint, requestOrigin, requireUser, resolveOpenRouterKey } from "../_auth.js";

/** GET /api/providers/health — is a key available to this account? */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    res.status(405).json({ error: "Method not allowed." });
    return;
  }
  res.setHeader("Cache-Control", "no-store");

  const user = await requireUser(req, res);
  if (!user) return;

  const { key, source } = resolveOpenRouterKey(req, user.role);
  const origin = requestOrigin(req);
  res.status(200).json({
    status: "ok",
    service: "motion-studio",
    openrouter: {
      configured: Boolean(key),
      source,
      keyFingerprint: source === "byok" ? keyFingerprint(key) : null,
    },
    publicUrl: origin,
    canHostVideo: Boolean(origin),
  });
}
