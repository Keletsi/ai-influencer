import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getCurrentUser, loginWithGoogle, logoutSession } from "./api";
import type { AuthUser } from "./types";

const user: AuthUser = {
  uid: "user-123",
  email: "creator@example.com",
  displayName: "Creative User",
  photoURL: null,
  role: "user",
  disabled: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-02T00:00:00.000Z",
  lastLoginAt: "2026-01-02T00:00:00.000Z",
};

function jsonResponse(payload: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  } as Response;
}

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("auth API", () => {
  it("uses a same-origin cookie session and treats 401 as signed out", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: "unauthorized" }, 401));

    await expect(getCurrentUser()).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/me",
      expect.objectContaining({ credentials: "same-origin", cache: "no-store" }),
    );
  });

  it("posts the ID token in the JSON body, not a bearer header", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ user }));

    await expect(loginWithGoogle("id-token")).resolves.toEqual(user);

    const [path, init] = fetchMock.mock.calls[0];
    expect(path).toBe("/api/auth/google");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ idToken: "id-token" });
    expect(new Headers(init.headers).has("Authorization")).toBe(false);
    expect(init.credentials).toBe("same-origin");
  });

  it("logs out through the backend endpoint", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));

    await expect(logoutSession()).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/logout",
      expect.objectContaining({ method: "POST", credentials: "same-origin" }),
    );
  });
});
