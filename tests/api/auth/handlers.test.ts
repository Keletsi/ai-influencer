import { describe, expect, it } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";

import googleHandler from "../../../api/auth/google.js";
import logoutHandler from "../../../api/auth/logout.js";
import meHandler from "../../../api/auth/me.js";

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

function makeReq(partial: Partial<VercelRequest>): VercelRequest {
  return { method: "GET", headers: {}, query: {}, ...partial } as unknown as VercelRequest;
}

describe("Vercel auth functions", () => {
  it("rejects non-POST /api/auth/google", async () => {
    const res = makeRes();
    await googleHandler(makeReq({ method: "GET" }), res);
    expect(res.statusCode).toBe(405);
    expect(res.headers.allow).toBe("POST");
  });

  it("requires an ID token on /api/auth/google", async () => {
    const res = makeRes();
    await googleHandler(makeReq({ method: "POST", body: {} }), res);
    expect(res.statusCode).toBe(400);
    expect(res.body).toMatchObject({ error: expect.stringContaining("ID token") });
  });

  it("returns an empty user when /api/auth/me has no credentials", async () => {
    const res = makeRes();
    await meHandler(makeReq({ method: "GET", headers: {} }), res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ user: null });
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("clears the session cookie on /api/auth/logout", () => {
    const res = makeRes();
    logoutHandler(makeReq({ method: "POST", headers: {} }), res);
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(String(res.headers["set-cookie"])).toContain("firebase_session=");
    expect(String(res.headers["set-cookie"])).toContain("Max-Age=0");
  });
});
