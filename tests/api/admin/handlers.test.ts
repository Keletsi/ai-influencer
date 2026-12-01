import { describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";

import { DEFAULT_ADMIN_EMAIL } from "../../../server/auth-routes.js";
import { requireAdminRequest, type AdminAuthServices } from "../../../api/admin/_shared.js";
import accessHandler from "../../../api/admin/access.js";
import creditsHandler from "../../../api/admin/credits.js";
import transactionsHandler from "../../../api/admin/transactions.js";
import usersHandler from "../../../api/admin/users.js";

interface FakeResponse extends VercelResponse {
  statusCode: number;
  headers: Record<string, unknown>;
  body: unknown;
}

function makeRes(): FakeResponse {
  const res = {
    statusCode: 200,
    headers: {} as Record<string, unknown>,
    body: undefined as unknown,
    setHeader(name: string, value: unknown) {
      this.headers[name.toLowerCase()] = value;
      return this;
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res as unknown as FakeResponse;
}

function makeReq(partial: Partial<VercelRequest> = {}): VercelRequest {
  return { method: "GET", headers: {}, query: {}, ...partial } as unknown as VercelRequest;
}

function profileDb(profile: Record<string, unknown>) {
  return {
    doc: () => ({
      get: async () => ({ exists: true, data: () => profile }),
    }),
  };
}

function services(profile: Record<string, unknown>): AdminAuthServices {
  return {
    auth: {
      verifyIdToken: vi.fn(async () => ({ uid: profile.uid as string })),
      verifySessionCookie: vi.fn(async () => ({ uid: profile.uid as string })),
    },
    db: profileDb(profile),
  };
}

const adminProfile = {
  uid: "uid-admin",
  email: DEFAULT_ADMIN_EMAIL,
  displayName: "Admin",
  role: "admin",
  disabled: false,
};

describe("Vercel admin functions", () => {
  it.each([
    ["users", usersHandler, "GET"],
    ["credits", creditsHandler, "POST"],
    ["access", accessHandler, "POST"],
    ["transactions", transactionsHandler, "GET"],
  ])("rejects %s without a session", async (_name, handler, method) => {
    const res = makeRes();
    await handler(makeReq({ method, body: {} }), res);
    expect(res.statusCode).toBe(401);
    expect(res.body).toMatchObject({ error: "Authentication required." });
  });

  it("rejects the wrong method before touching authentication", async () => {
    const res = makeRes();
    await usersHandler(makeReq({ method: "POST" }), res);
    expect(res.statusCode).toBe(405);
    expect(res.headers.allow).toBe("GET");
  });

  it("accepts the configured admin and rejects an ordinary user", async () => {
    const adminRes = makeRes();
    const admin = await requireAdminRequest(
      makeReq({ headers: { authorization: "Bearer token" } }),
      adminRes,
      services(adminProfile),
    );
    expect(admin?.uid).toBe("uid-admin");
    expect(adminRes.statusCode).toBe(200);

    const userRes = makeRes();
    const user = await requireAdminRequest(
      makeReq({ headers: { authorization: "Bearer token" } }),
      userRes,
      services({ ...adminProfile, uid: "uid-user", email: "user@example.test", role: "user" }),
    );
    expect(user).toBeNull();
    expect(userRes.statusCode).toBe(403);
    expect(userRes.body).toMatchObject({ error: "Administrator access required." });
  });

  it("does not promote a stored admin whose email is no longer the configured one", async () => {
    const res = makeRes();
    const result = await requireAdminRequest(
      makeReq({ headers: { authorization: "Bearer token" } }),
      res,
      services({ ...adminProfile, email: "former-admin@example.test" }),
    );
    expect(result).toBeNull();
    expect(res.statusCode).toBe(403);
  });

  it("treats a disabled account as forbidden", async () => {
    const res = makeRes();
    const result = await requireAdminRequest(
      makeReq({ headers: { authorization: "Bearer token" } }),
      res,
      services({ ...adminProfile, disabled: true }),
    );
    expect(result).toBeNull();
    expect(res.statusCode).toBe(403);
  });
});
