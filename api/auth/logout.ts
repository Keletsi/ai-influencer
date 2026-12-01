import type { VercelRequest, VercelResponse } from "@vercel/node";

import { getSessionCookie, isMutationOriginAllowed } from "../../server/auth-routes.js";
import { clearSessionCookie, methodNotAllowed, sendError } from "./_shared.js";

/**
 * POST /api/auth/logout
 *
 * Vercel counterpart of the Express route in server/auth-routes.js: clears
 * the server-owned session cookie. Origin-checked when a cookie is present so
 * another site cannot force a logout.
 */
export default function handler(req: VercelRequest, res: VercelResponse): void {
  if (req.method !== "POST") {
    methodNotAllowed(res, "POST");
    return;
  }
  res.setHeader("Cache-Control", "no-store");

  if (getSessionCookie(req) && !isMutationOriginAllowed(req)) {
    sendError(res, 403, "Cross-origin cookie requests are not allowed.");
    return;
  }

  clearSessionCookie(res);
  res.status(200).json({ ok: true });
}
