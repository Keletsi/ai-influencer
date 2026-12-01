import { describe, expect, it } from "vitest";

import { canAccessJob, generationCostCents, resolveCredentials, validateRequiredMedia } from "./generation.js";

describe("generation job authorization", () => {
  const owner = { uid: "user-1", role: "user" };
  const otherUser = { uid: "user-2", role: "user" };
  const admin = { uid: "admin-1", role: "admin" };

  it("allows a signed-in owner to access their job", () => {
    expect(canAccessJob({ ownerId: "user-1" }, owner)).toBe(true);
  });

  it("rejects another ordinary user", () => {
    expect(canAccessJob({ ownerId: "user-1" }, otherUser)).toBe(false);
  });

  it("allows the server-controlled admin role to inspect jobs", () => {
    expect(canAccessJob({ ownerId: "user-1" }, admin)).toBe(true);
  });

  it("does not expose legacy unowned jobs to ordinary users", () => {
    expect(canAccessJob({ ownerId: null }, owner)).toBe(false);
    expect(canAccessJob({ ownerId: null }, admin)).toBe(true);
  });

  it("fails closed without a job or verified user", () => {
    expect(canAccessJob(null, owner)).toBe(false);
    expect(canAccessJob({ ownerId: "user-1" }, null)).toBe(false);
  });
});

describe("generation credit pricing policy", () => {
  const plane = {
    provider: "openrouter",
    model: { providerModel: "bytedance/seedance-2.0", surface: "video" },
    settings: { duration: 5 },
  };

  it("reserves the catalog ZAR estimate for server-key tester runs", () => {
    expect(generationCostCents(plane, { source: "server" }, { uid: "user-1", role: "user" })).toBe(623);
  });

  it("charges ordinary users even if a BYOK header slips through", () => {
    expect(generationCostCents(plane, { source: "byok" }, { uid: "user-1", role: "user" })).toBe(623);
  });

  it("does not charge the configured admin", () => {
    expect(generationCostCents(plane, { source: "byok" }, { uid: "admin-1", role: "admin" })).toBe(0);
    expect(generationCostCents(plane, { source: "server" }, { uid: "admin-1", role: "admin" })).toBe(0);
  });

  it("forces non-admin testers onto the backend key even when BYOK is present", () => {
    const previous = process.env.OPENROUTER_API_KEY;
    process.env.OPENROUTER_API_KEY = "server-test-key";
    try {
      const req = { headers: { "x-openrouter-key": "browser-test-key" } };
      const tester = resolveCredentials("openrouter", req, { uid: "user-1", role: "user" });
      const admin = resolveCredentials("openrouter", req, { uid: "admin-1", role: "admin" });
      expect(tester).toEqual({ key: "server-test-key", source: "server" });
      expect(admin).toEqual({ key: "browser-test-key", source: "byok" });
    } finally {
      if (previous === undefined) delete process.env.OPENROUTER_API_KEY;
      else process.env.OPENROUTER_API_KEY = previous;
    }
  });
});

describe("required media inputs", () => {
  const fluxEdit = { providerModel: "black-forest-labs/flux-video-edit" };
  const seedance = { providerModel: "bytedance/seedance-2.5" };

  it("rejects clip-only models when no video is attached", () => {
    expect(() => validateRequiredMedia(fluxEdit, {})).toThrow(/needs a source clip/);
    expect(() => validateRequiredMedia(fluxEdit, { video: [] })).toThrow(/needs a source clip/);
  });

  it("accepts clip-only models once a public video is attached", () => {
    expect(() =>
      validateRequiredMedia(fluxEdit, { video: [{ url: "https://example.com/clip.mp4" }] }),
    ).not.toThrow();
  });

  it("rejects a local clip when no public origin can serve it", () => {
    expect(() =>
      validateRequiredMedia(fluxEdit, { video: [{ url: "/api/uploads/file/clip.mp4" }] }),
    ).toThrow(/public HTTPS URL/);
  });

  it("accepts a local clip when PUBLIC_URL is configured", () => {
    expect(() =>
      validateRequiredMedia(
        fluxEdit,
        { video: [{ url: "/api/uploads/file/clip.mp4" }] },
        "https://app.example.com",
      ),
    ).not.toThrow();
  });

  it("does not require media for models that can start from text", () => {
    expect(() => validateRequiredMedia(seedance, {})).not.toThrow();
  });
});
