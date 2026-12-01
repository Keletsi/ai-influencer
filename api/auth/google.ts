import type { VercelRequest, VercelResponse } from "@vercel/node";

import {
  AuthError,
  SESSION_COOKIE_MAX_AGE_SECONDS,
  ensureUserProfile,
} from "../../server/auth-routes.js";
import {
  FirebaseConfigurationError,
  getFirebaseAuth,
  getFirestore,
} from "../../server/firebase.js";
import { applySessionCookie, methodNotAllowed, sendError } from "./_shared.js";

/**
 * POST /api/auth/google
 *
 * Vercel counterpart of the Express route in server/auth-routes.js: verifies
 * the Firebase Google ID token, creates/refreshes the users/{uid} profile and
 * sets the server-owned session cookie.
 */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method !== "POST") {
    methodNotAllowed(res, "POST");
    return;
  }
  res.setHeader("Cache-Control", "no-store");

  const idToken = typeof req.body?.idToken === "string" ? req.body.idToken.trim() : "";
  if (!idToken || idToken.length > 16_384) {
    sendError(res, 400, "A Firebase Google ID token is required.");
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

  let decoded;
  try {
    decoded = await auth.verifyIdToken(idToken, true);
  } catch {
    sendError(res, 401, "Invalid or expired Google ID token.");
    return;
  }

  let profile;
  try {
    profile = await ensureUserProfile(db, decoded);
  } catch (error) {
    if (error instanceof AuthError) {
      sendError(res, error.status, error.message);
      return;
    }
    if (error instanceof FirebaseConfigurationError) {
      sendError(res, 503, error.message);
      return;
    }
    sendError(res, 500, "Could not save the user profile.");
    return;
  }

  if (profile.disabled) {
    sendError(res, 403, "This account is disabled.");
    return;
  }

  let sessionCookie;
  try {
    sessionCookie = await auth.createSessionCookie(idToken, {
      expiresIn: SESSION_COOKIE_MAX_AGE_SECONDS * 1000,
    });
  } catch {
    sendError(res, 401, "Could not create an authenticated session.");
    return;
  }

  applySessionCookie(res, sessionCookie);
  res.status(200).json({ user: profile });
}
