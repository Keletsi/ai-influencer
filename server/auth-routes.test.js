import express from "express";
import http from "node:http";
import { once } from "node:events";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_ADMIN_EMAIL,
  SESSION_COOKIE_MAX_AGE_SECONDS,
  SESSION_COOKIE_NAME,
  USER_PROFILE_FIELDS,
  clearedSessionCookieOptions,
  configuredAdminEmail,
  createRequireAdmin,
  createRequireAuth,
  ensureUserProfile,
  getBearerToken,
  googleIdentityFromClaims,
  isMutationOriginAllowed,
  parseCookies,
  publicUserProfile,
  registerAuthRoutes,
  sessionCookieOptions,
} from "./auth-routes.js";

const servers = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        }),
    ),
  );
});

function claims(uid, email, overrides = {}) {
  return {
    uid,
    email,
    email_verified: true,
    name: "Verified User",
    picture: "https://example.test/avatar.png",
    providers: ["google.com"],
    firebase: { sign_in_provider: "google.com" },
    ...overrides,
  };
}

function fakeDb(initial = {}) {
  const docs = new Map(Object.entries(initial));
  const read = (ref) => {
    const value = docs.get(ref.path);
    return {
      exists: value !== undefined,
      data: () => (value === undefined ? undefined : JSON.parse(JSON.stringify(value))),
    };
  };

  return {
    docs,
    doc(documentPath) {
      const ref = { path: documentPath };
      return { ...ref, get: async () => read(ref) };
    },
    async runTransaction(callback) {
      return callback({
        get: async (ref) => read(ref),
        set: (ref, value) => docs.set(ref.path, JSON.parse(JSON.stringify(value))),
      });
    },
  };
}

function fakeAuth(tokens) {
  return {
    verifyIdToken: vi.fn(async (token, checkRevoked) => {
      expect(checkRevoked).toBe(true);
      if (!tokens[token]) {
        const error = new Error("invalid token");
        error.code = "auth/invalid-id-token";
        throw error;
      }
      return tokens[token];
    }),
    createSessionCookie: vi.fn(async (token) => `session-for-${token}`),
    verifySessionCookie: vi.fn(async (cookie, checkRevoked) => {
      expect(checkRevoked).toBe(true);
      const token = cookie.replace(/^session-for-/, "");
      if (!tokens[token]) {
        const error = new Error("invalid session");
        error.code = "auth/session-cookie-expired";
        throw error;
      }
      return tokens[token];
    }),
  };
}

async function startHarness({
  tokens = {},
  seed = {},
  adminEmail = "admin@example.test",
  db: dbOverride,
} = {}) {
  const auth = fakeAuth(tokens);
  const db = dbOverride ?? fakeDb(seed);
  const app = express();
  app.use(express.json());
  registerAuthRoutes(app, { auth, db, adminEmail, isProduction: false });

  const requireAuth = createRequireAuth({ auth, db, adminEmail });
  const requireAdmin = createRequireAdmin({ adminEmail });
  app.get("/private", requireAuth, (req, res) => {
    res.json({ uid: req.user.uid, authMethod: req.authMethod });
  });
  app.post("/private", requireAuth, (req, res) => {
    res.json({ uid: req.user.uid, authMethod: req.authMethod });
  });
  app.get("/admin", requireAuth, requireAdmin, (req, res) => {
    res.json({ email: req.user.email, role: req.user.role });
  });

  const server = app.listen(0, "127.0.0.1");
  servers.push(server);
  await once(server, "listening");
  return { server, auth, db, port: server.address().port };
}

function request(server, { method = "GET", path, headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: server.address().port,
        path,
        method,
        headers: {
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: text ? JSON.parse(text) : null,
          });
        });
      },
    );
    req.on("error", reject);
    if (body !== undefined) req.write(JSON.stringify(body));
    req.end();
  });
}

async function googleLogin(server, token, extraBody = {}) {
  return request(server, {
    method: "POST",
    path: "/api/auth/google",
    body: { idToken: token, ...extraBody },
  });
}

function sessionCookie(response) {
  const header = response.headers["set-cookie"]?.[0];
  return header ? header.split(";", 1)[0] : null;
}

describe("auth/session helpers", () => {
  it("creates a 14-day HttpOnly SameSite=Lax cookie and Secure in production", () => {
    expect(SESSION_COOKIE_MAX_AGE_SECONDS).toBe(1_209_600);
    expect(sessionCookieOptions({ secure: true })).toEqual({
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/",
      maxAge: 1_209_600,
    });
    expect(clearedSessionCookieOptions({ secure: true })).toEqual({
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/",
    });
  });

  it("parses cookies and Bearer headers without accepting malformed schemes", () => {
    expect(parseCookies("a=1; firebase_session=abc.def; quoted=%2Fpath")).toEqual({
      a: "1",
      firebase_session: "abc.def",
      quoted: "/path",
    });
    expect(getBearerToken({ headers: { authorization: "Bearer id-token" } })).toBe("id-token");
    expect(getBearerToken({ headers: { authorization: "Basic id-token" } })).toBeNull();
  });

  it("allow-lists public profile fields and strips arbitrary document data", () => {
    const profile = publicUserProfile({
      uid: "uid-1",
      email: "USER@example.test",
      displayName: "User",
      photoURL: "https://example.test/a.png",
      role: "user",
      disabled: false,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      lastLoginAt: "2026-01-01T00:00:00.000Z",
      authProvider: "google.com",
      untrusted: "must not escape",
    });

    expect(Object.keys(profile).sort()).toEqual([...USER_PROFILE_FIELDS].sort());
    expect(profile.email).toBe("user@example.test");
    expect(profile.untrusted).toBeUndefined();
  });

  it("uses the server-controlled admin email and validates Google claims", () => {
    expect(configuredAdminEmail()).toBe(DEFAULT_ADMIN_EMAIL.toLowerCase());
    expect(configuredAdminEmail(" Owner@Example.test ")).toBe("owner@example.test");
    expect(googleIdentityFromClaims(claims("uid-1", "user@example.test")).email).toBe(
      "user@example.test",
    );
    expect(() =>
      googleIdentityFromClaims(claims("uid-1", "user@example.test", { email_verified: false })),
    ).toThrow(/verified/);
    expect(() =>
      googleIdentityFromClaims(
        claims("uid-1", "user@example.test", {
          providers: ["password"],
          firebase: { sign_in_provider: "password" },
        }),
      ),
    ).toThrow(/Google sign-in/);
    expect(() =>
      googleIdentityFromClaims(
        claims("uid-phone-only", "", { email_verified: false }),
      ),
    ).toThrow(/does not provide an email address/);
  });

  it("allows absent origins but rejects cross-origin cookie mutations", () => {
    const req = {
      method: "POST",
      headers: { host: "app.example.test", origin: "https://app.example.test" },
      protocol: "https",
    };
    expect(isMutationOriginAllowed(req, { env: {} })).toBe(true);
    expect(
      isMutationOriginAllowed(
        { ...req, headers: { ...req.headers, origin: "https://evil.example.test" } },
        { env: {} },
      ),
    ).toBe(false);
    expect(
      isMutationOriginAllowed({ ...req, headers: { host: "app.example.test" } }, { env: {} }),
    ).toBe(true);
  });

  it("writes only the approved identity/profile fields and preserves disabled state", async () => {
    const db = fakeDb({
      "users/uid-1": {
        uid: "uid-1",
        email: "old@example.test",
        disabled: true,
        createdAt: "2025-01-01T00:00:00.000Z",
        untrusted: "remove me",
      },
    });
    const now = vi.fn(() => "2026-01-02T00:00:00.000Z");

    const profile = await ensureUserProfile(
      db,
      claims("uid-1", "user@example.test"),
      { adminEmail: "admin@example.test", now },
    );
    const stored = db.docs.get("users/uid-1");

    expect(Object.keys(stored).sort()).toEqual([...USER_PROFILE_FIELDS].sort());
    expect(stored).toMatchObject({
      uid: "uid-1",
      email: "user@example.test",
      role: "user",
      disabled: true,
      createdAt: "2025-01-01T00:00:00.000Z",
      authProvider: "google.com",
    });
    expect(stored.untrusted).toBeUndefined();
    expect(profile.disabled).toBe(true);
  });
});

describe("authentication routes and middleware", () => {
  it("exchanges a verified Google token for a session and ignores client profile fields", async () => {
    const { server, auth, db } = await startHarness({
      tokens: { "id-user": claims("uid-user", "user@example.test") },
    });

    const login = await googleLogin(server, "id-user", {
      role: "admin",
      disabled: false,
      displayName: "Client Controlled",
      uid: "client-controlled",
    });

    expect(login.status).toBe(200);
    expect(login.body.user).toMatchObject({
      uid: "uid-user",
      email: "user@example.test",
      displayName: "Verified User",
      role: "user",
      disabled: false,
      authProvider: "google.com",
    });
    expect(auth.verifyIdToken).toHaveBeenCalledWith("id-user", true);
    expect(auth.createSessionCookie).toHaveBeenCalledWith("id-user", { expiresIn: 1_209_600_000 });
    expect(login.headers["set-cookie"][0]).toMatch(/HttpOnly/);
    expect(login.headers["set-cookie"][0]).toMatch(/SameSite=Lax/);
    expect(login.headers["set-cookie"][0]).toMatch(/Path=\//);
    expect(login.headers["set-cookie"][0]).not.toMatch(/Secure/);
    expect(Object.keys(db.docs.get("users/uid-user")).sort()).toEqual(
      [...USER_PROFILE_FIELDS].sort(),
    );

    const me = await request(server, {
      path: "/api/auth/me",
      headers: { Cookie: sessionCookie(login) },
    });
    expect(me.status).toBe(200);
    expect(me.body.user.uid).toBe("uid-user");

    const logout = await request(server, {
      method: "POST",
      path: "/api/auth/logout",
      headers: { Cookie: sessionCookie(login) },
    });
    expect(logout.status).toBe(200);
    expect(logout.body).toEqual({ ok: true });
    expect(logout.headers["set-cookie"][0]).toMatch(/Expires=Thu, 01 Jan 1970/);
  });

  it("returns null from /me without credentials", async () => {
    const { server } = await startHarness();
    const response = await request(server, { path: "/api/auth/me" });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ user: null });
  });

  it("treats an expired session cookie as signed out and clears it", async () => {
    const { server } = await startHarness();
    const response = await request(server, {
      path: "/api/auth/me",
      headers: { Cookie: "firebase_session=session-for-missing" },
    });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ user: null });
    expect(response.headers["set-cookie"][0]).toMatch(/Expires=Thu, 01 Jan 1970/);
  });

  it("keeps a valid session through a temporary profile-store outage", async () => {
    const failingDb = {
      doc() {
        return {
          get: async () => {
            const error = new Error("database unavailable");
            error.code = "unavailable";
            throw error;
          },
        };
      },
    };
    const { server } = await startHarness({
      tokens: { "id-user": claims("uid-user", "user@example.test") },
      db: failingDb,
    });

    const me = await request(server, {
      path: "/api/auth/me",
      headers: { Cookie: "firebase_session=session-for-id-user" },
    });
    expect(me.status).toBe(503);
    expect(me.headers["set-cookie"]).toBeUndefined();

    const privateCall = await request(server, {
      path: "/private",
      headers: { Cookie: "firebase_session=session-for-id-user" },
    });
    expect(privateCall.status).toBe(503);
    expect(privateCall.body.error).toBe("Authentication is temporarily unavailable.");
  });

  it("enforces Origin only for cookie mutations and supports Bearer API clients", async () => {
    const { server, port } = await startHarness({
      tokens: { "id-user": claims("uid-user", "user@example.test") },
    });
    const login = await googleLogin(server, "id-user");
    const cookie = sessionCookie(login);

    const crossOrigin = await request(server, {
      method: "POST",
      path: "/private",
      headers: { Cookie: cookie, Origin: "https://evil.example.test" },
    });
    expect(crossOrigin.status).toBe(403);

    const sameOrigin = await request(server, {
      method: "POST",
      path: "/private",
      headers: { Cookie: cookie, Origin: `http://127.0.0.1:${port}` },
    });
    expect(sameOrigin.status).toBe(200);
    expect(sameOrigin.body.authMethod).toBe("session");

    const noOrigin = await request(server, {
      method: "POST",
      path: "/private",
      headers: { Cookie: cookie },
    });
    expect(noOrigin.status).toBe(200);

    const bearer = await request(server, {
      method: "POST",
      path: "/private",
      headers: { Authorization: "Bearer id-user", Origin: "https://api-client.example.test" },
    });
    expect(bearer.status).toBe(200);
    expect(bearer.body.authMethod).toBe("bearer");
  });

  it("rejects disabled profiles and grants admin only to the configured email", async () => {
    const { server, db } = await startHarness({
      tokens: {
        "id-user": claims("uid-user", "user@example.test"),
        "id-admin": claims("uid-admin", "admin@example.test"),
      },
    });

    const userLogin = await googleLogin(server, "id-user");
    const adminLogin = await googleLogin(server, "id-admin");
    expect(adminLogin.body.user.role).toBe("admin");

    const ordinaryAdminAttempt = await request(server, {
      path: "/admin",
      headers: { Cookie: sessionCookie(userLogin) },
    });
    expect(ordinaryAdminAttempt.status).toBe(403);

    const adminAllowed = await request(server, {
      path: "/admin",
      headers: { Cookie: sessionCookie(adminLogin) },
    });
    expect(adminAllowed.status).toBe(200);
    expect(adminAllowed.body.role).toBe("admin");

    const stored = db.docs.get("users/uid-user");
    db.docs.set("users/uid-user", { ...stored, disabled: true });
    const disabled = await request(server, {
      path: "/private",
      headers: { Cookie: sessionCookie(userLogin) },
    });
    expect(disabled.status).toBe(403);
    expect(disabled.body.error).toMatch(/disabled/);
  });

  it("rejects unverified or non-Google tokens without creating a profile", async () => {
    const { server, db } = await startHarness({
      tokens: {
        unverified: claims("uid-unverified", "user@example.test", { email_verified: false }),
        password: claims("uid-password", "user@example.test", {
          providers: ["password"],
          firebase: { sign_in_provider: "password" },
        }),
      },
    });

    expect((await googleLogin(server, "unverified")).status).toBe(403);
    expect((await googleLogin(server, "password")).status).toBe(403);
    expect(db.docs.size).toBe(0);
    expect(SESSION_COOKIE_NAME).toBe("firebase_session");
  });
});
