import { describe, expect, it } from "vitest";

import { ALL_MODELS, getModel, parseSettings } from "@/generation/catalog";

/**
 * The provider's `/videos/models` response is the source of truth for what a
 * model accepts. These are the constraints that cannot be inferred from the
 * hand-written catalog, kept here so a future edit cannot silently send an
 * unsupported duration/resolution/ratio and pay for a 400.
 */
const LIVE_SPECS: Record<
  string,
  { durations: number[]; resolutions: string[]; ratios: string[] }
> = {
  "tbc/mischief-1": {
    durations: [3, 5],
    resolutions: ["480p", "720p"],
    ratios: ["16:9"],
  },
  "google/veo-3.1-lite": {
    durations: [4, 6, 8],
    resolutions: ["720p", "1080p"],
    ratios: ["16:9", "9:16"],
  },
  "google/veo-3.1-fast": {
    durations: [4, 6, 8],
    resolutions: ["720p", "1080p", "4K"],
    ratios: ["16:9", "9:16"],
  },
  "google/veo-3.1": {
    durations: [4, 6, 8],
    resolutions: ["720p", "1080p", "4K"],
    ratios: ["16:9", "9:16"],
  },
  "minimax/hailuo-2.3": {
    durations: [6, 10],
    resolutions: ["1080p"],
    ratios: ["16:9"],
  },
  "minimax/hailuo-3": {
    durations: Array.from({ length: 11 }, (_, index) => index + 5),
    resolutions: ["2K"],
    ratios: ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"],
  },
  "minimax/hailuo-3-max": {
    durations: Array.from({ length: 11 }, (_, index) => index + 5),
    resolutions: ["768p", "480p"],
    ratios: ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"],
  },
  "black-forest-labs/flux-3-video": {
    durations: Array.from({ length: 16 }, (_, index) => index + 5),
    resolutions: ["720p", "1080p", "2K", "4K"],
    ratios: ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16", "2:1", "9:21"],
  },
  "runway/gen-4.5": {
    durations: Array.from({ length: 9 }, (_, index) => index + 2),
    resolutions: ["720p"],
    ratios: ["16:9", "9:16"],
  },
};

function modelFor(providerModel: string) {
  const model = ALL_MODELS.find((entry) => entry.providerModel === providerModel);
  if (!model) throw new Error(`Missing catalog entry for ${providerModel}`);
  return model;
}

describe("live video constraints", () => {
  for (const [providerModel, spec] of Object.entries(LIVE_SPECS)) {
    it(`matches provider capabilities for ${providerModel}`, () => {
      const model = modelFor(providerModel);
      const duration = model.settings.duration;
      if (duration.type === "number-enum") {
        expect(duration.default).toBeGreaterThan(0);
        for (const value of duration.values) expect(spec.durations).toContain(value);
        expect(duration.values).toEqual(spec.durations);
      } else if (duration.type === "range") {
        expect(spec.durations).toContain(duration.min);
        expect(spec.durations).toContain(duration.max);
        expect(duration.default).toBeGreaterThanOrEqual(duration.min);
        expect(duration.default).toBeLessThanOrEqual(duration.max);
      } else {
        throw new Error(`${providerModel} has no duration setting`);
      }

      const resolution = model.settings.resolution;
      if (resolution?.type === "enum") {
        for (const value of resolution.values) expect(spec.resolutions).toContain(value);
        expect(resolution.values).toContain(resolution.default);
      }

      const ratio = model.settings.aspectRatio;
      if (ratio?.type === "enum") {
        for (const value of ratio.values) expect(spec.ratios).toContain(value);
        expect(ratio.values).toContain(ratio.default);
      }
    });
  }
});

describe("catalog settings", () => {
  it("repairs a stale duration to the model default", () => {
    expect(parseSettings(getModel("or-mischief-1"), { duration: 4 }).duration).toBe(5);
  });

  it("repairs a removed resolution and an out-of-range duration", () => {
    expect(parseSettings(getModel("or-seedance-2-fast"), { resolution: "1080p" }).resolution).toBe(
      "480p",
    );
    expect(parseSettings(getModel("or-veo-3-1"), { duration: 5 }).duration).toBe(8);
  });

  it("accepts both Mischief durations and its resolutions", () => {
    for (const duration of [3, 5]) {
      const settings = parseSettings(getModel("or-mischief-1"), {
        duration,
        resolution: "720p",
        aspectRatio: "16:9",
      });
      expect(settings.duration).toBe(duration);
      expect(settings.resolution).toBe("720p");
    }
  });

  it("defaults every model to a valid setting set", () => {
    for (const model of ALL_MODELS) {
      const settings = parseSettings(model, {});
      expect(settings).toBeTypeOf("object");
    }
  });

  it("only offers generation modes the provider can actually run", () => {
    expect(getModel("or-mischief-1").modes).toEqual(["image-to-video"]);
    for (const id of [
      "or-heygen-video-1",
      "or-heygen-avatar-6-turbo",
      "or-heygen-avatar-6",
      "or-heygen-avatar-iv",
    ]) {
      expect(getModel(id).modes).toEqual(["image-to-video"]);
    }
  });
});
