import type { VercelRequest, VercelResponse } from "@vercel/node";

import {
  configuredAdminEmail,
  getBearerToken,
  getSessionCookie,
  getUserProfile,
  isAdminEmail,
  isInvalidSessionError,
} from "../../server/auth-routes.js";
import {
  FirebaseConfigurationError,
  getFirebaseAuth,
  getFirestore,
} from "../../server/firebase.js";
import { clearSessionCookie, methodNotAllowed, sendError } from "./_shared.js";

/**
 * GET /api/auth/me
 *
 * Vercel counterpart of the Express route in server/auth-routes.js. Returns
 * the browser-safe profile for a bearer token or the session cookie, or
 * `{ user: null }` when there is no valid session.
 */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== "GET") {
    methodNotAllowed(res, "GET");
    return;
  }
  res.setHeader("Cache-Control", "no-store");

  if (!getBearerToken(req) && !getSessionCookie(req)) {
    res.status(200).json({ user: null });
    return;
  }

  let auth;
  let db;
  try {
    auth = getFirebaseAuth();
    db = getFirestore();
  } catch (error) {
    if (error instanceof FirebaseConfigurationError) {
      sendError(res, 503, error.message);
      return;
    }
    sendError(res, 500, "Authentication is temporarily unavailable.");
    return;
  }

  try {
    const bearer = getBearerToken(req);
    const decoded = bearer
      ? await auth.verifyIdToken(bearer, true)
      : await auth.verifySessionCookie(getSessionCookie(req), true);
    const profile = await getUserProfile(db, decoded?.uid);
    const adminEmail = configuredAdminEmail();
    const user =
      profile && !profile.disabled
        ? {
            ...profile,
            role:
              profile.role === "admin" && isAdminEmail(profile.email, adminEmail)
                ? "admin"
                : "user",
          }
        : null;
    if (!user && getSessionCookie(req)) clearSessionCookie(res);
    res.status(200).json({ user });
  } catch (error) {
    if (isInvalidSessionError(error)) {
      if (getSessionCookie(req)) clearSessionCookie(res);
      res.status(200).json({ user: null });
      return;
    }
    // A Firestore or network outage must not look like a sign-out.
    sendError(res, 503, "Authentication is temporarily unavailable.");
  }
}
