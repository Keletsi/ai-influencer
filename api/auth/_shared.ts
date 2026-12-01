import type { VercelResponse } from "@vercel/node";

import {
  SESSION_COOKIE_MAX_AGE_SECONDS,
  SESSION_COOKIE_NAME,
  clearedSessionCookieOptions,
  sessionCookieOptions,
} from "../../server/auth-routes.js";

interface CookieOptions {
  maxAge?: number;
  path?: string;
  httpOnly?: boolean;
  sameSite?: string;
  secure?: boolean;
}

function serializeCookie(name: string, value: string, options: CookieOptions): string {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  if (typeof options.maxAge === "number" && Number.isFinite(options.maxAge)) {
    parts.push(`Max-Age=${Math.floor(options.maxAge)}`);
  }
  if (options.path) parts.push(`Path=${options.path}`);
  if (options.httpOnly) parts.push("HttpOnly");
  if (options.sameSite) {
    parts.push(`SameSite=${options.sameSite.charAt(0).toUpperCase()}${options.sameSite.slice(1)}`);
  }
  if (options.secure) parts.push("Secure");
  return parts.join("; ");
}

/**
 * Vercel has no Express `res.cookie`; serialize the same session cookie the
 * Express server sets in development. `sessionCookieOptions()` returns maxAge
 * in seconds (Express expects milliseconds), so apply it here as-is.
 */
export function applySessionCookie(res: VercelResponse, sessionCookie: string): void {
  res.setHeader(
    "Set-Cookie",
    serializeCookie(SESSION_COOKIE_NAME, sessionCookie, {
      ...sessionCookieOptions(),
      maxAge: SESSION_COOKIE_MAX_AGE_SECONDS,
    }),
  );
}

export function clearSessionCookie(res: VercelResponse): void {
  res.setHeader(
    "Set-Cookie",
    serializeCookie(SESSION_COOKIE_NAME, "", {
      ...clearedSessionCookieOptions(),
      maxAge: 0,
    }),
  );
}

export function sendError(res: VercelResponse, status: number, error: string): void {
  res.setHeader("Cache-Control", "no-store");
  res.status(status).json({ error });
}

export function methodNotAllowed(res: VercelResponse, allowed: string): void {
  res.setHeader("Allow", allowed);
  sendError(res, 405, "Method not allowed.");
}
