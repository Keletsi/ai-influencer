import { describe, expect, it } from "vitest";

import {
  DEFAULT_USD_TO_ZAR,
  MODEL_PRICES,
  PricingError,
  estimateModelCostCents,
  formatZarCents,
  usdToZarCents,
} from "./model-prices.js";

describe("rand-denominated model pricing", () => {
  it("covers the full priced OpenRouter catalog rather than three models", () => {
    expect(Object.keys(MODEL_PRICES).length).toBeGreaterThanOrEqual(38);
    expect(MODEL_PRICES["bytedance/seedance-2.0"]).toBeDefined();
    expect(MODEL_PRICES["alibaba/wan-3.0"]).toBeDefined();
    expect(MODEL_PRICES["minimax/hailuo-3"]).toBeDefined();
    expect(MODEL_PRICES["google/veo-3.1"]).toBeDefined();
    expect(MODEL_PRICES["openai/gpt-5-image"]).toBeDefined();
    expect(MODEL_PRICES["bytedance-seed/seedream-5-5"]).toBeDefined();
    expect(MODEL_PRICES["bytedance-seed/seedream-5-0-lite"]).toBeDefined();
  });

  it("converts USD to rand cents at the studio exchange rate without markup", () => {
    expect(DEFAULT_USD_TO_ZAR).toBe(18.5);
    expect(usdToZarCents(1, 18.5)).toBe(1850);
    expect(usdToZarCents(0.01, 18.5)).toBe(19);
  });

  it("prices Seedance, Wan and Hailuo runs in rand", () => {
    expect(estimateModelCostCents("bytedance/seedance-2.0", { duration: 5 })).toBe(623);
    expect(estimateModelCostCents("alibaba/wan-3.0", { duration: 5 })).toBe(463);
    expect(estimateModelCostCents("minimax/hailuo-3", { duration: 6 })).toBe(1443);
  });

  it("prices image models per output", () => {
    expect(estimateModelCostCents("openai/gpt-5-image-mini", { outputCount: 1 })).toBe(15);
    expect(estimateModelCostCents("google/gemini-3-pro-image", { outputCount: 2 })).toBe(444);
  });

  it("prices the Seedream face-cleared image models in rand", () => {
    expect(estimateModelCostCents("bytedance-seed/seedream-5-5", { outputCount: 1 })).toBe(37);
    expect(estimateModelCostCents("bytedance-seed/seedream-5-0-lite", { outputCount: 1 })).toBe(65);
  });

  it("prices a clip edit as one flat video estimate", () => {
    expect(estimateModelCostCents("black-forest-labs/flux-video-edit", {})).toBe(278);
  });

  it("rejects missing duration, unknown models and unmeasured megapixel pricing", () => {
    expect(() => estimateModelCostCents("bytedance/seedance-2.0", {})).toThrow(PricingError);
    expect(() => estimateModelCostCents("unknown/model", { duration: 5 })).toThrow(PricingError);
    expect(() => estimateModelCostCents("black-forest-labs/flux-video-upscale", {})).toThrow(
      /megapixels/,
    );
  });

  it("formats rand cents for account balances", () => {
    expect(formatZarCents(1000)).toMatch(/R\s?10,00/);
    expect(formatZarCents(0)).toMatch(/R\s?0,00/);
  });
});
