import type { VercelRequest, VercelResponse } from "@vercel/node";

import {
  configuredAdminEmail,
  getBearerToken,
  getSessionCookie,
  getUserProfile,
  isAdminEmail,
  isInvalidSessionError,
  isMutationOriginAllowed,
} from "../server/auth-routes.js";
import {
  FirebaseConfigurationError,
  getFirebaseAuth,
  getFirestore,
} from "../server/firebase.js";

/** Values shipped in .env.example - never a working key. */
const PLACEHOLDER_KEYS = ["your_openrouter_api_key_here", "your_api_key", "sk-or-v1-"];

export interface AuthedUser {
  uid: string;
  email: string | null;
  role: "admin" | "user";
  disabled?: boolean;
}

export function sanitizeKey(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const key = raw.trim().replace(/^["']|["']$/g, "").trim();
  if (!key) return null;
  if (PLACEHOLDER_KEYS.includes(key)) return null;
  return key;
}

/** Same 10…4 hint the Express server shows; never the whole key. */
export function keyFingerprint(key: string | null): string | null {
  if (typeof key !== "string") return null;
  const clean = key.trim();
  if (clean.length < 12) return null;
  return `${clean.slice(0, 10)}…${clean.slice(-4)}`;
}

export function requestOrigin(req: VercelRequest): string {
  const forwarded = req.headers["x-forwarded-proto"];
  const proto =
    (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(",")[0]?.trim() || "https";
  const hostHeader = req.headers["x-forwarded-host"] ?? req.headers.host;
  const host = (Array.isArray(hostHeader) ? hostHeader[0] : hostHeader)?.split(",")[0]?.trim();
  return host ? `${proto}://${host}` : "";
}

/**
 * Server key by default; the configured admin may override it with a key held
 * in their browser (`x-openrouter-key`). Ordinary users always spend the
 * deployment key, so generated credits — not a pasted key — are what pays.
 */
export function resolveOpenRouterKey(
  req: VercelRequest,
  role: "admin" | "user",
): { key: string | null; source: "byok" | "server" | "none" } {
  const header = req.headers["x-openrouter-key"];
  const fromHeader = role === "admin" ? sanitizeKey(Array.isArray(header) ? header[0] : header) : null;
  if (fromHeader) return { key: fromHeader, source: "byok" };

  const fromEnv = sanitizeKey(process.env.OPENROUTER_API_KEY);
  if (fromEnv) return { key: fromEnv, source: "server" };

  return { key: null, source: "none" };
}

/**
 * Best-effort identity for status endpoints: no response is written, so a page
 * can render before auth has settled. Used only to decide whether an admin's
 * browser key may override the deployment key.
 */
export async function optionalUser(req: VercelRequest): Promise<AuthedUser | null> {
  const bearer = getBearerToken(req);
  const cookie = getSessionCookie(req);
  if (!bearer && !cookie) return null;

  try {
    const auth = getFirebaseAuth();
    const db = getFirestore();
    const decoded = bearer
      ? await auth.verifyIdToken(bearer, true)
      : await auth.verifySessionCookie(cookie ?? "", true);
    const profile = await getUserProfile(db, decoded?.uid);
    if (!profile || profile.disabled) return null;

    const role =
      profile.role === "admin" && isAdminEmail(profile.email, configuredAdminEmail())
        ? "admin"
        : "user";

    return {
      uid: profile.uid,
      email: typeof profile.email === "string" ? profile.email : null,
      role,
      disabled: profile.disabled,
    };
  } catch {
    return null;
  }
}

/**
 * Verify a bearer token or session cookie and load the live profile. Shared by
 * the proxied generation routes so a disabled account can never spend credits
 * and a Firestore blip is reported as 503 rather than a silent sign-out.
 */
export async function requireUser(
  req: VercelRequest,
  res: VercelResponse,
): Promise<AuthedUser | null> {
  const bearer = getBearerToken(req);
  const cookie = getSessionCookie(req);

  if (!bearer && !cookie) {
    res.status(401).json({ error: "Authentication required." });
    return null;
  }

  const method = String(req.method || "GET").toUpperCase();
  if (cookie && !bearer && method !== "GET" && method !== "HEAD" && !isMutationOriginAllowed(req)) {
    res.status(403).json({ error: "Cross-origin cookie requests are not allowed." });
    return null;
  }

  try {
    const auth = getFirebaseAuth();
    const db = getFirestore();
    const decoded = bearer
      ? await auth.verifyIdToken(bearer, true)
      : await auth.verifySessionCookie(cookie ?? "", true);
    const profile = await getUserProfile(db, decoded?.uid);

    if (!profile) {
      res.status(401).json({ error: "Authentication required." });
      return null;
    }
    if (profile.disabled) {
      res.status(403).json({ error: "This account is disabled." });
      return null;
    }

    const role =
      profile.role === "admin" && isAdminEmail(profile.email, configuredAdminEmail())
        ? "admin"
        : "user";

    return {
      uid: profile.uid,
      email: typeof profile.email === "string" ? profile.email : null,
      role,
      disabled: profile.disabled,
    };
  } catch (error) {
    if (error instanceof FirebaseConfigurationError) {
      res.status(503).json({ error: error.message });
      return null;
    }
    if (isInvalidSessionError(error)) {
      res.status(401).json({ error: "Authentication required." });
      return null;
    }
    // A profile-store outage is not a sign-out; the browser can retry.
    res.status(503).json({ error: "Authentication is temporarily unavailable." });
    return null;
  }
}
