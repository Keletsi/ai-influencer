import type { VercelRequest, VercelResponse } from "@vercel/node";

import {
  keyFingerprint,
  optionalUser,
  requestOrigin,
  resolveOpenRouterKey,
} from "../_auth.js";

/**
 * GET /api/providers/health — is a key available to this account?
 *
 * Deliberately readable without a session: the studio asks before auth has
 * settled, and a 401 here used to look like "no key configured" and send an
 * admin to the BYOK field even though the deployment key was working.
 */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.setHeader("Allow", "GET, HEAD");
    res.status(405).json({ error: "Method not allowed." });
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
      /* A browser key belongs to the caller, so its hint is safe. The
         deployment key is never described beyond "server". */
      keyFingerprint: source === "byok" ? keyFingerprint(key) : null,
    },
    publicUrl: origin,
    canHostVideo: Boolean(origin),
  });
}
