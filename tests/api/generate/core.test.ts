import { afterEach, describe, expect, it } from "vitest";
import type { VercelRequest } from "@vercel/node";

import { resolveOpenRouterKey } from "../../../api/_auth.js";
import {
  GenerationError,
  applySeedanceEditOverrides,
  jobView,
  usageCostUsd,
  validatePlane,
  validateVideoSettings,
  videoStatus,
} from "../../../api/generate/_core.js";
import type { JobRecord } from "../../../api/generate/_store.js";

const ORIGINAL_KEY = process.env.OPENROUTER_API_KEY;

afterEach(() => {
  if (ORIGINAL_KEY === undefined) delete process.env.OPENROUTER_API_KEY;
  else process.env.OPENROUTER_API_KEY = ORIGINAL_KEY;
});

function req(headers: Record<string, string> = {}): VercelRequest {
  return { method: "POST", headers } as unknown as VercelRequest;
}

describe("generation plane validation", () => {
  it("rejects a provider the server cannot run", () => {
    expect(() => validatePlane({ provider: "fal", providerModel: "a/b" })).toThrow(GenerationError);
  });

  it("keeps only media entries with a URL and normalises duration", () => {
    const plane = validatePlane({
      provider: "openrouter",
      providerModel: "google/veo-3.1",
      model: "veo",
      surface: "video",
      prompt: { text: "  a cat  " },
      settings: { duration: "8", resolution: "720p" },
      media: {
        start: [{ url: "https://example.com/a.png", name: "a.png" }, { name: "missing" }],
        reference: "not-a-list",
      },
    });
    expect(plane.model.surface).toBe("video");
    expect(plane.prompt).toBe("a cat");
    expect(plane.settings.duration).toBe(8);
    expect(plane.media.start).toHaveLength(1);
    expect(plane.media.reference).toBeUndefined();
  });

  it("stops clip-only editors before a paid request", () => {
    expect(() =>
      validatePlane({
        provider: "openrouter",
        providerModel: "black-forest-labs/flux-video-edit",
        surface: "video",
        prompt: { text: "edit this" },
      }),
    ).toThrow(/needs a source clip/);
  });
});

describe("provider credentials", () => {
  it("uses the deployment key for ordinary members, ignoring a pasted header", () => {
    process.env.OPENROUTER_API_KEY = "sk-or-v1-server-key-value";
    const resolved = resolveOpenRouterKey(req({ "x-openrouter-key": "sk-or-v1-user-key" }), "user");
    expect(resolved).toEqual({ key: "sk-or-v1-server-key-value", source: "server" });
  });

  it("lets the configured admin override the deployment key", () => {
    process.env.OPENROUTER_API_KEY = "sk-or-v1-server-key-value";
    const resolved = resolveOpenRouterKey(req({ "x-openrouter-key": "sk-or-v1-admin-key" }), "admin");
    expect(resolved).toEqual({ key: "sk-or-v1-admin-key", source: "byok" });
  });

  it("reports no key when only a placeholder is present", () => {
    process.env.OPENROUTER_API_KEY = "your_openrouter_api_key_here";
    expect(resolveOpenRouterKey(req(), "user")).toEqual({ key: null, source: "none" });
  });
});

describe("live provider settings", () => {
  const spec = {
    durations: [3, 5],
    resolutions: ["480p", "720p"],
    ratios: ["16:9"],
  };

  function mischief(settings: Record<string, unknown>) {
    return validatePlane({
      provider: "openrouter",
      providerModel: "tbc/mischief-1",
      model: "or-mischief-1",
      surface: "video",
      prompt: { text: "a boat" },
      media: {},
      settings,
    });
  }

  it("rejects a duration the provider does not serve", () => {
    expect(() => validateVideoSettings(mischief({ duration: 4 }), spec)).toThrow(
      /Duration 4s is not supported/,
    );
  });

  it("rejects an unsupported resolution or ratio", () => {
    expect(() =>
      validateVideoSettings(mischief({ duration: 5, resolution: "1080p" }), spec),
    ).toThrow(/Resolution 1080p is not supported/);
    expect(() =>
      validateVideoSettings(mischief({ duration: 5, aspectRatio: "9:16" }), spec),
    ).toThrow(/Aspect ratio 9:16 is not supported/);
  });

  it("accepts a supported combination", () => {
    expect(() =>
      validateVideoSettings(mischief({ duration: 5, resolution: "720p", aspectRatio: "16:9" }), spec),
    ).not.toThrow();
  });
});

describe("Seedance edit parameters", () => {
  const seedance = validatePlane({
    provider: "openrouter",
    providerModel: "bytedance/seedance-2.0-mini",
    surface: "video",
    mode: "video-to-video",
    prompt: { text: "make the on-screen text legible" },
    media: { video: [{ url: "https://example.com/source.mp4" }] },
    settings: { aspectRatio: "16:9", duration: 5, resolution: "480p" },
  });

  it("forces adaptive ratio and source duration for a Seedance clip edit", () => {
    const body: Record<string, unknown> = { aspect_ratio: "16:9", duration: 5 };
    expect(applySeedanceEditOverrides(seedance, body)).toBe(true);
    expect(body.aspect_ratio).toBe("adaptive");
    expect(body.duration).toBe(-1);
  });

  it("leaves text-to-video and other providers alone", () => {
    const text = validatePlane({
      provider: "openrouter",
      providerModel: "bytedance/seedance-2.0-mini",
      surface: "video",
      mode: "text-to-video",
      prompt: { text: "a boat" },
      settings: { aspectRatio: "16:9", duration: 5 },
    });
    const textBody: Record<string, unknown> = { aspect_ratio: "16:9", duration: 5 };
    expect(applySeedanceEditOverrides(text, textBody)).toBe(false);
    expect(textBody.duration).toBe(5);

    const other = { ...seedance, model: { ...seedance.model, providerModel: "runway/aleph-2" } };
    const otherBody: Record<string, unknown> = { aspect_ratio: "16:9", duration: 5 };
    expect(applySeedanceEditOverrides(other, otherBody)).toBe(false);
    expect(otherBody.aspect_ratio).toBe("16:9");
  });
});

describe("provider status parsing", () => {  it("reads signed urls and usage from either response envelope", () => {
    const parsed = videoStatus({
      data: { status: "completed", usage: { cost: 0.12 } },
      urls: [{ url: "https://cdn.example/a.mp4" }],
      expires_at: 1_900_000_000,
    });
    expect(parsed.state).toBe("completed");
    expect(parsed.providerUrls).toEqual(["https://cdn.example/a.mp4"]);
    expect(usageCostUsd(parsed.usage)).toBe(0.12);
    expect(parsed.providerUrlsExpireAt).toBe(1_900_000_000);
  });

  it("does not expose storage or owner internals to the studio", () => {
    const job: JobRecord = {
      requestId: "0f4b1c2e-3a4b-4c5d-8e9f-0123456789ab",
      ownerId: "user-secret",
      billable: true,
      provider: "openrouter",
      providerModel: "google/veo-3.1",
      model: "veo",
      surface: "video",
      prompt: "a cat",
      status: "completed",
      createdAt: 1,
      urls: ["/api/generate/content/0f4b1c2e-3a4b-4c5d-8e9f-0123456789ab/0"],
      sources: [{ kind: "blob", id: "results/x", url: "https://blob.example/x" }],
      costUsd: 0.4,
    };
    const view = jobView(job);
    expect(view.kind).toBe("video");
    expect(view.urls).toHaveLength(1);
    expect(view.ownerId).toBeUndefined();
    expect(view.sources).toBeUndefined();
    expect(view.billable).toBeUndefined();
  });
});
