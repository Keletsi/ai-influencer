import express from "express";

import {
  FirebaseConfigurationError,
  getFirebaseAuth,
  getFirestore,
} from "./firebase.js";

export const DEFAULT_ADMIN_EMAIL = "ThabisoKeletsi@gmail.com";
export const SESSION_COOKIE_NAME = "firebase_session";
export const SESSION_COOKIE_MAX_AGE_SECONDS = 14 * 24 * 60 * 60;

export const USER_PROFILE_FIELDS = Object.freeze([
  "uid",
  "email",
  "displayName",
  "photoURL",
  "role",
  "disabled",
  "balanceCents",
  "reservedCents",
  "lifetimeGrantedCents",
  "lifetimeSpentCents",
  "creditUpdatedAt",
  "createdAt",
  "updatedAt",
  "lastLoginAt",
  "authProvider",
]);

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export class AuthError extends Error {
  constructor(message, status = 401) {
    super(message);
    this.name = "AuthError";
    this.status = status;
  }
}

/**
 * Firebase Admin errors that mean the cookie or token itself is no longer
 * valid. Anything else (a Firestore outage, a network blip) must not sign the
 * visitor out — mobile clients lose their session that way.
 */
const INVALID_SESSION_CODES = new Set([
  "auth/session-cookie-expired",
  "auth/session-cookie-revoked",
  "auth/invalid-session-cookie",
  "auth/invalid-id-token",
  "auth/id-token-expired",
  "auth/id-token-revoked",
  "auth/user-disabled",
  "auth/argument-error",
]);

export function isInvalidSessionError(error) {
  return typeof error?.code === "string" && INVALID_SESSION_CODES.has(error.code);
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function configuredAdminEmail(value = process.env.ADMIN_EMAIL) {
  const email = normalizeEmail(value);
  return email || normalizeEmail(DEFAULT_ADMIN_EMAIL);
}

export function isAdminEmail(email, adminEmail = configuredAdminEmail()) {
  const normalized = normalizeEmail(email);
  return Boolean(normalized) && normalized === normalizeEmail(adminEmail);
}

export function roleForEmail(email, adminEmail = configuredAdminEmail()) {
  return isAdminEmail(email, adminEmail) ? "admin" : "user";
}

function publicTimestamp(value) {
  if (typeof value === "string") return value;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  if (value && typeof value.toDate === "function") {
    const date = value.toDate();
    if (date instanceof Date && !Number.isNaN(date.getTime())) return date.toISOString();
  }
  return null;
}

function publicCreditCents(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function publicBalanceCents(value) {
  return Number.isSafeInteger(value) ? value : 0;
}

/** Allow-list the exact browser-safe profile shape; never spread a document. */
export function publicUserProfile(profile) {
  if (!isRecord(profile) || typeof profile.uid !== "string" || !profile.uid) return null;
  return {
    uid: profile.uid,
    email: normalizeEmail(profile.email),
    displayName: typeof profile.displayName === "string" ? profile.displayName : "",
    photoURL: typeof profile.photoURL === "string" ? profile.photoURL : "",
    role: profile.role === "admin" ? "admin" : "user",
    disabled: profile.disabled === true,
    balanceCents: publicBalanceCents(profile.balanceCents),
    reservedCents: publicCreditCents(profile.reservedCents),
    lifetimeGrantedCents: publicCreditCents(profile.lifetimeGrantedCents),
    lifetimeSpentCents: publicCreditCents(profile.lifetimeSpentCents),
    creditUpdatedAt: publicTimestamp(profile.creditUpdatedAt),
    createdAt: publicTimestamp(profile.createdAt),
    updatedAt: publicTimestamp(profile.updatedAt),
    lastLoginAt: publicTimestamp(profile.lastLoginAt),
    authProvider: "google.com",
  };
}

function validUid(uid) {
  return typeof uid === "string" && uid.length > 0 && uid.length <= 128 && !uid.includes("/");
}

/** Validate the verified token's claims before using any identity fields. */
export function googleIdentityFromClaims(claims) {
  if (!isRecord(claims) || !validUid(claims.uid)) {
    throw new AuthError("Google sign-in token is missing a valid user ID.");
  }
  const email = normalizeEmail(claims.email);
  if (!email || !email.includes("@")) {
    throw new AuthError(
      "This Google account does not provide an email address. Add an email address to the Google account or sign in with a Gmail/Workspace account.",
      403,
    );
  }
  if (claims.email_verified !== true) {
    throw new AuthError(
      "This Google account's email is not verified. Verify the email in your Google account settings, then sign in again.",
      403,
    );
  }

  const signInProvider = claims.firebase?.sign_in_provider;
  const providers = Array.isArray(claims.providers) ? claims.providers : [];
  const usedGoogle =
    typeof signInProvider === "string"
      ? signInProvider === "google.com"
      : providers.includes("google.com");
  if (!usedGoogle) {
    throw new AuthError("This endpoint requires Google sign-in.", 403);
  }

  return {
    uid: claims.uid,
    email,
    displayName: typeof claims.name === "string" ? claims.name : "",
    photoURL: typeof claims.picture === "string" ? claims.picture : "",
  };
}

/**
 * Atomically creates/refreshes a server-owned users/{uid} profile. The complete
 * document is replaced with this allow-list so client-supplied fields cannot be
 * persisted and legacy non-profile fields are not retained.
 */
export async function ensureUserProfile(db, claims, options = {}) {
  const identity = googleIdentityFromClaims(claims);
  const adminEmail = options.adminEmail ?? configuredAdminEmail(options.env?.ADMIN_EMAIL);
  const now = options.now ? options.now() : new Date().toISOString();
  const ref = db.doc(`users/${identity.uid}`);

  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const existing = snapshot.exists && isRecord(snapshot.data()) ? snapshot.data() : {};
    const profile = {
      uid: identity.uid,
      email: identity.email,
      displayName:
        identity.displayName || (typeof existing.displayName === "string" ? existing.displayName : ""),
      photoURL:
        identity.photoURL || (typeof existing.photoURL === "string" ? existing.photoURL : ""),
      role: roleForEmail(identity.email, adminEmail),
      disabled: existing.disabled === true,
      balanceCents: publicBalanceCents(existing.balanceCents),
      reservedCents: publicCreditCents(existing.reservedCents),
      lifetimeGrantedCents: publicCreditCents(existing.lifetimeGrantedCents),
      lifetimeSpentCents: publicCreditCents(existing.lifetimeSpentCents),
      creditUpdatedAt: publicTimestamp(existing.creditUpdatedAt),
      createdAt: publicTimestamp(existing.createdAt) ?? now,
      updatedAt: now,
      lastLoginAt: now,
      authProvider: "google.com",
    };
    transaction.set(ref, profile);
    return publicUserProfile(profile);
  });
}

export async function getUserProfile(db, uid) {
  if (!validUid(uid)) return null;
  const snapshot = await db.doc(`users/${uid}`).get();
  if (!snapshot.exists) return null;
  return publicUserProfile(snapshot.data());
}

export function parseCookies(header) {
  const cookies = {};
  if (typeof header !== "string") return cookies;

  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 1) continue;
    const name = part.slice(0, separator).trim();
    if (!name || Object.hasOwn(cookies, name)) continue;
    const raw = part.slice(separator + 1).trim();
    try {
      cookies[name] = decodeURIComponent(raw);
    } catch {
      cookies[name] = raw;
    }
  }
  return cookies;
}

export function getSessionCookie(req) {
  const value = parseCookies(req?.headers?.cookie)[SESSION_COOKIE_NAME];
  return typeof value === "string" && value ? value : null;
}

export function getBearerToken(req) {
  const header = req?.headers?.authorization;
  if (typeof header !== "string") return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1] : null;
}

export function sessionCookieOptions(options = {}) {
  const secure =
    typeof options.secure === "boolean"
      ? options.secure
      : process.env.NODE_ENV === "production" || process.argv.includes("--prod");
  return {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: SESSION_COOKIE_MAX_AGE_SECONDS,
  };
}

export function clearedSessionCookieOptions(options = {}) {
  const { maxAge: _maxAge, ...cookieOptions } = sessionCookieOptions(options);
  return cookieOptions;
}

export function setSessionCookie(res, sessionCookie, options = {}) {
  res.cookie(SESSION_COOKIE_NAME, sessionCookie, sessionCookieOptions(options));
}

export function clearSessionCookie(res, options = {}) {
  res.clearCookie(SESSION_COOKIE_NAME, clearedSessionCookieOptions(options));
}

export function normalizeOrigin(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return url.origin.toLowerCase();
  } catch {
    return null;
  }
}

function firstHeader(value) {
  if (typeof value === "string") return value.split(",")[0].trim();
  if (Array.isArray(value) && typeof value[0] === "string") {
    return value[0].split(",")[0].trim();
  }
  return "";
}

function requestOrigin(req) {
  const host = firstHeader(req?.headers?.host);
  if (!host) return null;
  const forwardedProtocol = firstHeader(req?.headers?.["x-forwarded-proto"]).toLowerCase();
  const protocol =
    forwardedProtocol === "https" || forwardedProtocol === "http"
      ? forwardedProtocol
      : req?.protocol || (req?.socket?.encrypted ? "https" : "http");
  return normalizeOrigin(`${protocol}://${host}`);
}

export function isMutationOriginAllowed(req, options = {}) {
  if (SAFE_METHODS.has(String(req?.method || "GET").toUpperCase())) return true;

  const originHeader = req?.headers?.origin;
  if (Array.isArray(originHeader)) return false;
  if (typeof originHeader !== "string" || !originHeader.trim()) return true;

  const origin = normalizeOrigin(originHeader);
  if (!origin) return false;

  const env = options.env ?? process.env;
  const configured = [
    options.appOrigin,
    env.APP_ORIGIN,
    env.PUBLIC_URL,
    ...(Array.isArray(options.allowedOrigins) ? options.allowedOrigins : []),
  ]
    .map(normalizeOrigin)
    .filter(Boolean);

  return origin === requestOrigin(req) || configured.includes(origin);
}

export function requireSameOriginForCookie(req, res, next) {
  if (!getSessionCookie(req) || isMutationOriginAllowed(req)) return next();
  return res.status(403).json({ error: "Cross-origin cookie requests are not allowed." });
}

function servicesFor(options) {
  if (options.auth && options.db) return { auth: options.auth, db: options.db };
  return { auth: getFirebaseAuth(), db: getFirestore() };
}

async function verifyRequest(req, auth) {
  const bearer = getBearerToken(req);
  if (bearer) {
    const decoded = await auth.verifyIdToken(bearer, true);
    return { decoded, authMethod: "bearer" };
  }

  const sessionCookie = getSessionCookie(req);
  if (sessionCookie) {
    const decoded = await auth.verifySessionCookie(sessionCookie, true);
    return { decoded, authMethod: "session" };
  }

  return null;
}

function profileForRequest(profile, options) {
  if (!profile) return null;
  const adminEmail = options.adminEmail ?? configuredAdminEmail(options.env?.ADMIN_EMAIL);
  return {
    ...profile,
    role: profile.role === "admin" && isAdminEmail(profile.email, adminEmail) ? "admin" : "user",
  };
}

function noStore(res) {
  res.setHeader("Cache-Control", "no-store");
}

function sendError(res, status, error) {
  noStore(res);
  return res.status(status).json({ error });
}

function configurationResponse(res, error) {
  if (error instanceof FirebaseConfigurationError) {
    return sendError(res, 503, error.message);
  }
  return null;
}

export function createRequireAuth(options = {}) {
  let services;
  const getServices = () => {
    if (!services) services = servicesFor(options);
    return services;
  };

  return async function requireAuth(req, res, next) {
    try {
      const { auth, db } = getServices();
      const verified = await verifyRequest(req, auth);
      if (!verified) return sendError(res, 401, "Authentication required.");

      if (
        verified.authMethod === "session" &&
        !isMutationOriginAllowed(req, {
          appOrigin: options.appOrigin,
          env: options.env,
          allowedOrigins: options.allowedOrigins,
        })
      ) {
        return sendError(res, 403, "Cross-origin cookie requests are not allowed.");
      }

      const profile = await getUserProfile(db, verified.decoded?.uid);
      if (!profile) return sendError(res, 401, "Authentication required.");
      if (profile.disabled) return sendError(res, 403, "This account is disabled.");

      req.user = profileForRequest(profile, options);
      req.authMethod = verified.authMethod;
      return next();
    } catch (error) {
      const configuration = configurationResponse(res, error);
      if (configuration) return configuration;
      if (error instanceof AuthError) return sendError(res, error.status, error.message);
      if (isInvalidSessionError(error)) return sendError(res, 401, "Authentication required.");
      // A profile-store outage is not a sign-out: keep the cookie and let the
      // client retry instead of silently dropping the session.
      return sendError(res, 503, "Authentication is temporarily unavailable.");
    }
  };
}

export function createRequireAdmin(options = {}) {
  return function requireAdmin(req, res, next) {
    if (!req.user) return sendError(res, 401, "Authentication required.");
    const adminEmail = options.adminEmail ?? configuredAdminEmail(options.env?.ADMIN_EMAIL);
    if (req.user.role !== "admin" || !isAdminEmail(req.user.email, adminEmail)) {
      return sendError(res, 403, "Administrator access required.");
    }
    return next();
  };
}

export const requireAuth = createRequireAuth();
export const requireAdmin = createRequireAdmin();

async function optionalProfile(req, auth, db, options) {
  const verified = await verifyRequest(req, auth);
  if (!verified) return null;
  const profile = await getUserProfile(db, verified.decoded?.uid);
  if (!profile || profile.disabled) return null;
  return profileForRequest(profile, options);
}

/** Register the narrowed authentication API at /api/auth. */
export function registerAuthRoutes(app, options = {}) {
  const router = express.Router();
  let services;
  const getServices = () => {
    if (!services) services = servicesFor(options);
    return services;
  };
  const cookieOptions = {
    secure:
      options.isProduction ??
      (process.env.NODE_ENV === "production" || process.argv.includes("--prod")),
  };

  router.post("/google", async (req, res) => {
    const idToken = typeof req.body?.idToken === "string" ? req.body.idToken.trim() : "";
    if (!idToken || idToken.length > 16_384) {
      return sendError(res, 400, "A Firebase Google ID token is required.");
    }

    let auth;
    let decoded;
    try {
      ({ auth } = getServices());
      decoded = await auth.verifyIdToken(idToken, true);
    } catch (error) {
      const configuration = configurationResponse(res, error);
      if (configuration) return configuration;
      return sendError(res, 401, "Invalid or expired Google ID token.");
    }

    let profile;
    try {
      const { db } = getServices();
      profile = await ensureUserProfile(db, decoded, {
        adminEmail: options.adminEmail,
        env: options.env,
        now: options.now,
      });
    } catch (error) {
      if (error instanceof AuthError) return sendError(res, error.status, error.message);
      const configuration = configurationResponse(res, error);
      if (configuration) return configuration;
      return sendError(res, 500, "Could not save the user profile.");
    }

    if (profile.disabled) return sendError(res, 403, "This account is disabled.");

    let sessionCookie;
    try {
      sessionCookie = await auth.createSessionCookie(idToken, {
        expiresIn: SESSION_COOKIE_MAX_AGE_SECONDS * 1000,
      });
    } catch {
      return sendError(res, 401, "Could not create an authenticated session.");
    }

    noStore(res);
    setSessionCookie(res, sessionCookie, cookieOptions);
    return res.json({ user: profile });
  });

  router.get("/me", async (req, res) => {
    if (!getBearerToken(req) && !getSessionCookie(req)) {
      noStore(res);
      return res.json({ user: null });
    }

    let auth;
    let db;
    try {
      ({ auth, db } = getServices());
    } catch (error) {
      const configuration = configurationResponse(res, error);
      if (configuration) return configuration;
      return sendError(res, 500, "Authentication is temporarily unavailable.");
    }

    try {
      const user = await optionalProfile(req, auth, db, options);
      if (!user && getSessionCookie(req)) clearSessionCookie(res, cookieOptions);
      noStore(res);
      return res.json({ user });
    } catch (error) {
      if (isInvalidSessionError(error)) {
        if (getSessionCookie(req)) clearSessionCookie(res, cookieOptions);
        noStore(res);
        return res.json({ user: null });
      }
      const configuration = configurationResponse(res, error);
      if (configuration) return configuration;
      // Keep a valid cookie through a transient outage; the browser polls again.
      return sendError(res, 503, "Authentication is temporarily unavailable.");
    }
  });

  router.post("/logout", requireSameOriginForCookie, (req, res) => {
    noStore(res);
    clearSessionCookie(res, cookieOptions);
    return res.json({ ok: true });
  });

  app.use("/api/auth", router);
  return router;
}
