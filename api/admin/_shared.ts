import type { VercelRequest, VercelResponse } from "@vercel/node";

import { errorResponse } from "../../server/admin-routes.js";
import {
  configuredAdminEmail,
  getBearerToken,
  getSessionCookie,
  getUserProfile,
  isAdminEmail,
  isInvalidSessionError,
  isMutationOriginAllowed,
} from "../../server/auth-routes.js";
import {
  FirebaseConfigurationError,
  getFirebaseAuth,
  getFirestore,
} from "../../server/firebase.js";
import { sendError } from "../auth/_shared.js";

export interface AdminProfile {
  uid: string;
  email: string;
  role: "admin" | "user";
  disabled: boolean;
  [field: string]: unknown;
}

export interface AdminAuthServices {
  auth: {
    verifyIdToken(token: string, checkRevoked: boolean): Promise<{ uid?: string }>;
    verifySessionCookie(cookie: string, checkRevoked: boolean): Promise<{ uid?: string }>;
  };
  db: unknown;
}

/**
 * The Vercel counterpart of `requireAuth` + `requireAdmin`. Admin endpoints
 * live only under `api/` in production — the Express middleware in server.js
 * never runs there, so this repeats the checks against the same helpers.
 */
export async function requireAdminRequest(
  req: VercelRequest,
  res: VercelResponse,
  services?: AdminAuthServices,
): Promise<AdminProfile | null> {
  const bearer = getBearerToken(req);
  const sessionCookie = getSessionCookie(req);
  if (!bearer && !sessionCookie) {
    sendError(res, 401, "Authentication required.");
    return null;
  }

  // A cookie-backed mutation must come from this site.
  if (sessionCookie && !bearer && !isMutationOriginAllowed(req)) {
    sendError(res, 403, "Cross-origin cookie requests are not allowed.");
    return null;
  }

  let auth;
  let db;
  try {
    auth = services?.auth ?? getFirebaseAuth();
    db = services?.db ?? getFirestore();
  } catch (error) {
    if (error instanceof FirebaseConfigurationError) {
      sendError(res, 503, error.message);
      return null;
    }
    sendError(res, 500, "Authentication is temporarily unavailable.");
    return null;
  }

  try {
    const decoded = bearer
      ? await auth.verifyIdToken(bearer, true)
      : await auth.verifySessionCookie(sessionCookie ?? "", true);
    const profile = await getUserProfile(db, decoded?.uid);
    if (!profile) {
      sendError(res, 401, "Authentication required.");
      return null;
    }
    if (profile.disabled) {
      sendError(res, 403, "This account is disabled.");
      return null;
    }

    const adminEmail = configuredAdminEmail();
    const role =
      profile.role === "admin" && isAdminEmail(profile.email, adminEmail) ? "admin" : "user";
    if (role !== "admin") {
      sendError(res, 403, "Administrator access required.");
      return null;
    }

    return { ...profile, role };
  } catch (error) {
    if (isInvalidSessionError(error)) {
      sendError(res, 401, "Authentication required.");
      return null;
    }
    // A profile-store outage is not a sign-out; the page can retry.
    sendError(res, 503, "Authentication is temporarily unavailable.");
    return null;
  }
}

/** Maps the shared admin error shape onto a Vercel response. */
export function sendAdminError(res: VercelResponse, error: unknown): void {
  errorResponse(res, error);
}
