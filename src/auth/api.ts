import type { AuthUser, AuthUserResponse } from "./types";

export class AuthApiError extends Error {
  readonly status: number;

  constructor(message: string, status = 0) {
    super(message);
    this.name = "AuthApiError";
    this.status = status;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function responseError(payload: unknown, status: number): string {
  if (isRecord(payload)) {
    if (typeof payload.error === "string" && payload.error.trim()) {
      return payload.error;
    }
    if (isRecord(payload.error)) {
      const nestedMessage = payload.error.message;
      if (typeof nestedMessage === "string" && nestedMessage.trim()) {
        return nestedMessage;
      }
    }
    if (typeof payload.message === "string" && payload.message.trim()) {
      return payload.message;
    }
  }

  if (status === 401) {
    return "Your session has expired. Please sign in again.";
  }
  if (status === 403) {
    return "This account does not have permission to continue.";
  }
  if (status === 429) {
    return "Too many attempts. Please wait a moment and try again.";
  }
  if (status >= 500) {
    return "The sign-in service is temporarily unavailable. Please try again shortly.";
  }
  return "The request could not be completed. Please try again.";
}

/**
 * Small same-origin JSON client for the cookie-backed auth endpoints.
 * Firebase ID tokens are only passed in request bodies, never in headers or storage.
 */
export async function authRequest<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body !== undefined) {
    headers.set("Content-Type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      credentials: "same-origin",
      cache: "no-store",
      headers,
    });
  } catch {
    throw new AuthApiError(
      "Could not reach the sign-in service. Check your connection and try again.",
      0,
    );
  }

  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    // A successful empty response is still valid for logout-like endpoints.
  }

  if (!response.ok) {
    throw new AuthApiError(responseError(payload, response.status), response.status);
  }

  return payload as T;
}

export async function getCurrentUser(): Promise<AuthUser | null> {
  try {
    const payload = await authRequest<AuthUserResponse | null>("/api/auth/me");
    return payload?.user ?? null;
  } catch (error) {
    if (error instanceof AuthApiError && error.status === 401) {
      return null;
    }
    throw error;
  }
}

export async function loginWithGoogle(idToken: string): Promise<AuthUser> {
  const payload = await authRequest<AuthUserResponse>("/api/auth/google", {
    method: "POST",
    body: JSON.stringify({ idToken }),
  });

  if (!payload?.user) {
    throw new AuthApiError("Sign-in succeeded, but no account was returned. Please try again.");
  }
  return payload.user;
}

export async function logoutSession(): Promise<void> {
  await authRequest<{ ok: boolean }>("/api/auth/logout", { method: "POST" });
}
