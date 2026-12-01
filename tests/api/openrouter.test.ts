import { describe, expect, it } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";

import handler, { isAllowedRequest } from "../../api/openrouter.js";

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
    end() {
      return this;
    },
  };
  return res as unknown as FakeResponse;
}

function makeReq(partial: Partial<VercelRequest> = {}): VercelRequest {
  return { method: "GET", headers: {}, query: {}, ...partial } as unknown as VercelRequest;
}

describe("Vercel OpenRouter proxy", () => {
  it("rejects an anonymous caller before reading the deployment key", async () => {
    const res = makeRes();
    await handler(makeReq({ query: { path: "models" } }), res);
    expect(res.statusCode).toBe(401);
    expect(res.body).toEqual({ error: "Authentication required." });
  });

  it("allows only the endpoints the app uses", () => {
    expect(isAllowedRequest("POST", "videos")).toBe(true);
    expect(isAllowedRequest("POST", "images")).toBe(true);
    expect(isAllowedRequest("GET", "models")).toBe(true);
    expect(isAllowedRequest("GET", "videos/models")).toBe(true);
    expect(isAllowedRequest("GET", "videos/abc123")).toBe(true);
    expect(isAllowedRequest("GET", "videos/abc123/content")).toBe(true);

    expect(isAllowedRequest("GET", "key")).toBe(false);
    expect(isAllowedRequest("POST", "key")).toBe(false);
    expect(isAllowedRequest("DELETE", "videos")).toBe(false);
    expect(isAllowedRequest("GET", "")).toBe(false);
    expect(isAllowedRequest("GET", "videos/../key")).toBe(false);
  });
});
