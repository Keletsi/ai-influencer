/**
 * Server-owned copy of the public studio catalog prices.
 *
 * OpenRouter bills in USD; tester balances are held in rand cents. The rate is
 * intentionally the same USD_TO_ZAR value used by the studio's price labels so
 * the amount shown before a run matches the amount reserved. There is no markup.
 */
export const DEFAULT_USD_TO_ZAR = 18.5;

export const MODEL_PRICES = Object.freeze({
  "bytedance/seedance-2.0-mini": { usd: 0.03363, unit: "second", surface: "video" },
  "bytedance/seedance-2.0-fast": { usd: 0.0538, unit: "second", surface: "video" },
  "bytedance/seedance-2.0": { usd: 0.06726, unit: "second", surface: "video" },
  "bytedance/seedance-2.5-flash": { usd: 0.06726, unit: "second", surface: "video" },
  "bytedance/seedance-2.5": { usd: 0.1028, unit: "second", surface: "video" },
  "google/veo-3.1-lite": { usd: 0.05, unit: "second", surface: "video" },
  "google/veo-3.1-fast": { usd: 0.1, unit: "second", surface: "video" },
  "google/veo-3.1": { usd: 0.4, unit: "second", surface: "video" },
  "google/gemini-omni-1.2-flash": { usd: 0.069504, unit: "second", surface: "video" },
  "google/gemini-omni-1.1-flash": { usd: 0.10136, unit: "second", surface: "video" },
  "alibaba/wan-3.0": { usd: 0.05, unit: "second", surface: "video" },
  "alibaba/wan-3.0-prime": { usd: 0.068, unit: "second", surface: "video" },
  "alibaba/happyhorse-1.1": { usd: 0.0988, unit: "second", surface: "video" },
  "alibaba/happyhorse-1.0": { usd: 0.0988, unit: "second", surface: "video" },
  "minimax/hailuo-3": { usd: 0.13, unit: "second", surface: "video" },
  "minimax/hailuo-3-max": { usd: 0.05, unit: "second", surface: "video" },
  "minimax/hailuo-2.3": { usd: 0.0817, unit: "second", surface: "video" },
  "x-ai/grok-imagine-video-1.5-lite": { usd: 0.02, unit: "second", surface: "video" },
  "x-ai/grok-imagine-video-1.5": { usd: 0.08, unit: "second", surface: "video" },
  "x-ai/grok-imagine-video": { usd: 0.05, unit: "second", surface: "video" },
  "runway/gen-4.5": { usd: 0.12, unit: "second", surface: "video" },
  "runway/aleph-2": { usd: 0.28, unit: "second", surface: "video" },
  "black-forest-labs/flux-3-video": { usd: 0.17, unit: "second", surface: "video" },
  "black-forest-labs/flux-video-edit": { usd: 0.15, unit: "video", surface: "video" },
  "black-forest-labs/flux-video-upscale": { usd: 0.035, unit: "megapixel-second", surface: "video" },
  "tbc/mischief-1": { usd: 0.005, unit: "second", surface: "video" },
  "heygen/heygen-video-1": { usd: 0.02, unit: "second", surface: "video" },
  "heygen/heygen-avatar-6-turbo": { usd: 0.05, unit: "second", surface: "video" },
  "heygen/heygen-avatar-6": { usd: 0.1, unit: "second", surface: "video" },
  "heygen/avatar-iv": { usd: 0.05, unit: "second", surface: "video" },
  "google/gemini-nano-banana-2.1": { usd: 0.03, unit: "image", surface: "image" },
  "google/gemini-3.1-flash-lite-image": { usd: 0.03, unit: "image", surface: "image" },
  "google/gemini-3.1-flash-image": { usd: 0.06, unit: "image", surface: "image" },
  "google/gemini-3-pro-image": { usd: 0.12, unit: "image", surface: "image" },
  "google/gemini-2.5-flash-image": { usd: 0.03, unit: "image", surface: "image" },
  "openai/gpt-5-image-mini": { usd: 0.008, unit: "image", surface: "image" },
  "openai/gpt-5-image": { usd: 0.04, unit: "image", surface: "image" },
  "openai/gpt-5.4-image-2": { usd: 0.03, unit: "image", surface: "image" },
  /* Measured against OpenRouter usage.cost: 5.5 at 1K returned $0.02, 5.0 Lite
     at 2K returned $0.035. Larger resolutions settle at the provider's real
     cost after the run, exactly like the other image models. */
  "bytedance-seed/seedream-5-5": { usd: 0.02, unit: "image", surface: "image" },
  "bytedance-seed/seedream-5-0-lite": { usd: 0.035, unit: "image", surface: "image" },
});

export class PricingError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = "PricingError";
    this.status = status;
  }
}

export function usdToZarRate(value = process.env.USD_TO_ZAR) {
  const rate = Number(value ?? DEFAULT_USD_TO_ZAR);
  if (!Number.isFinite(rate) || rate <= 0 || rate > 1000) {
    throw new PricingError("USD_TO_ZAR must be a positive exchange rate.");
  }
  return rate;
}

export function usdToZarCents(usd, rate = usdToZarRate()) {
  const value = Number(usd);
  if (!Number.isFinite(value) || value < 0) {
    throw new PricingError("Invalid provider price.");
  }
  return Math.ceil(value * rate * 100);
}

function pricedUnits(price, settings = {}) {
  if (price.unit === "image") {
    const count = Number(settings.outputCount ?? 1);
    if (!Number.isInteger(count) || count < 1 || count > 10) {
      throw new PricingError("Image output count must be between 1 and 10.");
    }
    return count;
  }

  if (price.unit === "second") {
    const seconds = Number(settings.duration);
    if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 3600) {
      throw new PricingError(
        "A valid duration is required to price this model. Choose a duration before generating.",
      );
    }
    return seconds;
  }

  if (price.unit === "megapixel-second") {
    const megapixelSeconds = Number(settings.megapixelSeconds);
    if (!Number.isFinite(megapixelSeconds) || megapixelSeconds <= 0) {
      throw new PricingError(
        "This upscale model is priced by input megapixels and is admin-only until its input size is measured.",
      );
    }
    return megapixelSeconds;
  }

  /* Clip editors derive their length from the source, which is not known when
     the hold is placed. Charge one representative video up front; settlement
     replaces it with the provider's measured usage cost. */
  if (price.unit === "video") {
    return 1;
  }

  throw new PricingError("This model does not have a supported credit price.");
}

/** Reserve the same no-markup ZAR estimate the studio displays for a run. */
export function estimateModelCostCents(providerModel, settings = {}, options = {}) {
  const price = MODEL_PRICES[providerModel];
  if (!price) {
    throw new PricingError(
      "This model is not enabled for tester credits yet. Choose a priced catalog model or ask the admin to run it.",
    );
  }
  if (options.surface && options.surface !== price.surface) {
    throw new PricingError("The selected model surface does not match its credit price.");
  }
  const units = pricedUnits(price, settings);
  return usdToZarCents(price.usd * units, options.usdToZar ?? usdToZarRate());
}

export function formatZarCents(cents) {
  const value = Number(cents);
  if (!Number.isFinite(value)) return "R0,00";
  /* Format manually instead of Intl.NumberFormat("en-ZA"): ICU data varies
     between machines and CI images, where the locale falls back to en-US and
     renders "R 10.00" instead of the South African "R 10,00". */
  const [whole, fraction] = (value / 100).toFixed(2).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `R ${grouped},${fraction}`;
}
