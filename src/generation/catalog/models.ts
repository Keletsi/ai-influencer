import type { MediaRole, Mode, ModelEntry, Provider, SettingField, Surface } from "./types";

/* OpenRouter is the primary provider. Every id below is a real upstream model
   id from GET /api/v1/videos/models or GET /api/v1/models; every `usd` figure
   is the "from" price OpenRouter advertises for that model, kept in USD
   because that is how OpenRouter bills. The studio renders the ZAR estimate.

   A model carries the modes it can actually serve, so the picker can answer
   "what can make this?" without a second, hand-maintained list. Cloudflare is
   kept as a small secondary route for the few models it already served, with
   no price shown where its billing is unknown. */

const ROLE_CAPS: Record<string, Partial<Record<MediaRole, number>>> = {
  frames: { start: 1, end: 1 },
  framesAndRefs: { start: 1, end: 1, reference: 9 },
  refs: { start: 1, end: 1, reference: 9, video: 3, audio: 3 },
  wideRefs: { start: 1, end: 1, reference: 30, video: 10, audio: 10 },
  videoOnly: { video: 1 },
  imageOnly: {},
  character: { reference: 8 },
};

const VIDEO_MODES: readonly Mode[] = ["text-to-video", "image-to-video"];
const START_MODES: readonly Mode[] = ["image-to-video"];
const REF_MODES: readonly Mode[] = ["text-to-video", "image-to-video", "video-to-video"];
const EDIT_MODES: readonly Mode[] = ["video-to-video"];
const IMAGE_MODES: readonly Mode[] = ["text-to-image"];

const baseRatio = {
  type: "enum",
  values: ["16:9", "9:16", "1:1", "4:3", "3:4"],
  default: "16:9",
} as const satisfies SettingField;

const hdRatio = {
  type: "enum",
  values: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
  default: "16:9",
} as const satisfies SettingField;

function videoSettings(opts: {
  resolutions?: readonly string[];
  defaultResolution?: string;
  minDuration?: number;
  maxDuration?: number;
  defaultDuration?: number;
  /** Exact durations the provider accepts. Used when the range is not contiguous. */
  durations?: readonly number[];
  audio?: boolean;
  ratios?: SettingField;
}): Record<string, SettingField> {
  const resolutions = opts.resolutions ?? ["480p", "720p"];
  const durations = Array.isArray(opts.durations) && opts.durations.length ? opts.durations : null;
  const preferredDuration = opts.defaultDuration ?? 5;
  const duration: SettingField = durations
    ? {
        type: "number-enum",
        values: durations,
        default: durations.includes(preferredDuration) ? preferredDuration : durations[0]!,
      }
    : {
        type: "range",
        min: opts.minDuration ?? 4,
        max: opts.maxDuration ?? 12,
        default: preferredDuration,
      };

  return {
    aspectRatio: opts.ratios ?? baseRatio,
    duration,
    resolution: {
      type: "enum",
      values: resolutions,
      default: opts.defaultResolution ?? resolutions[0]!,
    },
    ...(opts.audio === false ? {} : { generateAudio: { type: "boolean", default: false } }),
  };
}

function ratioValues(values: readonly string[], fallback = "16:9"): SettingField {
  return {
    type: "enum",
    values,
    default: values.includes(fallback) ? fallback : values[0]!,
  };
}

const imageSettings = {
  aspectRatio: {
    type: "enum",
    values: ["1:1", "4:3", "3:4", "16:9", "9:16"],
    default: "1:1",
  },
  resolution: { type: "enum", values: ["1K", "2K", "4K"], default: "1K" },
  outputFormat: { type: "enum", values: ["png", "jpg"], default: "png" },
} as const satisfies ModelEntry["settings"];

/* ------------------------------------------------------------------ */
/* OpenRouter video                                                    */
/* ------------------------------------------------------------------ */

export const orSeedanceMini: ModelEntry = {
  id: "or-seedance-2-mini",
  providerModel: "bytedance/seedance-2.0-mini",
  provider: "openrouter",
  surface: "video",
  modes: REF_MODES,
  label: "Seedance 2.0 Mini",
  blurb: "Cheapest Seedance. Text, first/last frames and reference clips, 480p or 720p.",
  roles: ROLE_CAPS.refs!,
  settings: videoSettings({ resolutions: ["480p", "720p"], minDuration: 4, maxDuration: 15 }),
  price: { usd: 0.03363, unit: "second", note: "480p" },
};

export const orSeedanceFast: ModelEntry = {
  id: "or-seedance-2-fast",
  providerModel: "bytedance/seedance-2.0-fast",
  provider: "openrouter",
  surface: "video",
  modes: REF_MODES,
  label: "Seedance 2.0 Fast",
  blurb: "The Fast tier — same motion language, lower cost and latency.",
  roles: ROLE_CAPS.refs!,
  settings: videoSettings({ resolutions: ["480p", "720p"], minDuration: 4, maxDuration: 15 }),
  price: { usd: 0.0538, unit: "second", note: "480p" },
};

export const orSeedance: ModelEntry = {
  id: "or-seedance-2",
  providerModel: "bytedance/seedance-2.0",
  provider: "openrouter",
  surface: "video",
  modes: REF_MODES,
  label: "Seedance 2.0",
  blurb: "The full Seedance 2.0 — up to 1080p, first/last frames, reference video and audio.",
  roles: ROLE_CAPS.wideRefs!,
  settings: videoSettings({ resolutions: ["480p", "720p", "1080p"], minDuration: 4, maxDuration: 15 }),
  price: { usd: 0.06726, unit: "second", note: "480p" },
};

export const orSeedance25Flash: ModelEntry = {
  id: "or-seedance-2-5-flash",
  providerModel: "bytedance/seedance-2.5-flash",
  provider: "openrouter",
  surface: "video",
  modes: REF_MODES,
  label: "Seedance 2.5 Flash",
  blurb: "2.5 Flash: adaptive shape, reference video and audio, up to 30s.",
  roles: ROLE_CAPS.wideRefs!,
  settings: videoSettings({
    resolutions: ["480p", "720p"],
    minDuration: 4,
    maxDuration: 30,
    defaultDuration: 5,
    ratios: hdRatio,
  }),
  price: { usd: 0.06726, unit: "second", note: "480p" },
};

export const orSeedance25: ModelEntry = {
  id: "or-seedance-2-5",
  providerModel: "bytedance/seedance-2.5",
  provider: "openrouter",
  surface: "video",
  modes: REF_MODES,
  label: "Seedance 2.5",
  blurb: "The full 2.5 — the highest-fidelity Seedance on OpenRouter.",
  roles: ROLE_CAPS.wideRefs!,
  settings: videoSettings({
    resolutions: ["720p", "1080p"],
    defaultResolution: "720p",
    minDuration: 4,
    maxDuration: 30,
    defaultDuration: 5,
    ratios: hdRatio,
  }),
  price: { usd: 0.1028, unit: "second", note: "720p" },
};

export const orVeo31Lite: ModelEntry = {
  id: "or-veo-3-1-lite",
  providerModel: "google/veo-3.1-lite",
  provider: "openrouter",
  surface: "video",
  modes: VIDEO_MODES,
  label: "Veo 3.1 Lite",
  blurb: "Google's lightest Veo — clean text-to-video and start-frame animation.",
  roles: ROLE_CAPS.frames!,
  settings: videoSettings({
    resolutions: ["720p", "1080p"],
    defaultResolution: "720p",
    durations: [4, 6, 8],
    defaultDuration: 8,
    ratios: ratioValues(["16:9", "9:16"]),
  }),
  price: { usd: 0.05, unit: "second" },
};

export const orVeo31Fast: ModelEntry = {
  id: "or-veo-3-1-fast",
  providerModel: "google/veo-3.1-fast",
  provider: "openrouter",
  surface: "video",
  modes: VIDEO_MODES,
  label: "Veo 3.1 Fast",
  blurb: "Veo 3.1 at speed — cinematic motion with a first frame to steer it.",
  roles: ROLE_CAPS.frames!,
  settings: videoSettings({
    resolutions: ["720p", "1080p", "4K"],
    defaultResolution: "720p",
    durations: [4, 6, 8],
    defaultDuration: 8,
    ratios: ratioValues(["16:9", "9:16"]),
  }),
  price: { usd: 0.1, unit: "second", note: "720p" },
};

export const orVeo31: ModelEntry = {
  id: "or-veo-3-1",
  providerModel: "google/veo-3.1",
  provider: "openrouter",
  surface: "video",
  modes: VIDEO_MODES,
  label: "Veo 3.1",
  blurb: "The full Veo 3.1 — the reference point for photoreal motion.",
  roles: ROLE_CAPS.frames!,
  settings: videoSettings({
    resolutions: ["720p", "1080p", "4K"],
    defaultResolution: "720p",
    durations: [4, 6, 8],
    defaultDuration: 8,
    ratios: ratioValues(["16:9", "9:16"]),
  }),
  price: { usd: 0.4, unit: "second", note: "720p" },
};

export const orGeminiOmni12: ModelEntry = {
  id: "or-gemini-omni-1-2-flash",
  providerModel: "google/gemini-omni-1.2-flash",
  provider: "openrouter",
  surface: "video",
  modes: REF_MODES,
  label: "Gemini Omni 1.2 Flash",
  blurb: "Omni multimodal — prompt, image, first frame, references and audio in one call.",
  roles: ROLE_CAPS.refs!,
  settings: videoSettings({
    resolutions: ["360p", "720p", "1080p", "4K"],
    defaultResolution: "720p",
    minDuration: 3,
    maxDuration: 15,
    defaultDuration: 8,
    ratios: ratioValues(["16:9", "9:16"]),
  }),
  price: { usd: 0.069504, unit: "second", note: "720p" },
};

export const orGeminiOmni11: ModelEntry = {
  id: "or-gemini-omni-1-1-flash",
  providerModel: "google/gemini-omni-1.1-flash",
  provider: "openrouter",
  surface: "video",
  modes: REF_MODES,
  label: "Gemini Omni 1.1 Flash",
  blurb: "The previous Omni Flash — still the widest input mix in the catalog.",
  roles: ROLE_CAPS.refs!,
  settings: videoSettings({
    resolutions: ["360p", "720p", "1080p", "4K"],
    defaultResolution: "720p",
    minDuration: 3,
    maxDuration: 10,
    defaultDuration: 8,
    ratios: ratioValues(["16:9", "9:16"]),
  }),
  price: { usd: 0.10136, unit: "second", note: "720p" },
};

export const orWan30: ModelEntry = {
  id: "or-wan-3-0",
  providerModel: "alibaba/wan-3.0",
  provider: "openrouter",
  surface: "video",
  modes: REF_MODES,
  label: "Wan 3.0",
  blurb: "Alibaba's Wan — text, first-frame and clip-guided video, up to 1080p.",
  roles: { start: 1, end: 1, reference: 4, video: 1 },
  settings: videoSettings({
    resolutions: ["480p", "720p", "1080p"],
    defaultResolution: "720p",
    minDuration: 2,
    maxDuration: 30,
    defaultDuration: 5,
  }),
  price: { usd: 0.05, unit: "second" },
};

export const orWan30Prime: ModelEntry = {
  id: "or-wan-3-0-prime",
  providerModel: "alibaba/wan-3.0-prime",
  provider: "openrouter",
  surface: "video",
  modes: REF_MODES,
  label: "Wan 3.0 Prime",
  blurb: "Wan's premium tier — text, frames or a source clip, with steadier motion.",
  roles: { start: 1, end: 1, video: 1 },
  settings: videoSettings({
    resolutions: ["480p", "720p", "1080p"],
    defaultResolution: "720p",
    minDuration: 2,
    maxDuration: 30,
    defaultDuration: 5,
  }),
  price: { usd: 0.068, unit: "second", note: "720p" },
};

export const orHappyHorse11: ModelEntry = {
  id: "or-happyhorse-1-1",
  providerModel: "alibaba/happyhorse-1.1",
  provider: "openrouter",
  surface: "video",
  modes: VIDEO_MODES,
  label: "Happy Horse 1.1",
  blurb: "Small, fast, clean text-to-video with a start frame.",
  roles: ROLE_CAPS.frames!,
  settings: videoSettings({
    resolutions: ["720p", "1080p"],
    defaultResolution: "720p",
    minDuration: 3,
    maxDuration: 15,
    defaultDuration: 5,
    audio: false,
  }),
  price: { usd: 0.0988, unit: "second", note: "720p" },
};

export const orHappyHorse10: ModelEntry = {
  id: "or-happyhorse-1-0",
  providerModel: "alibaba/happyhorse-1.0",
  provider: "openrouter",
  surface: "video",
  modes: VIDEO_MODES,
  label: "Happy Horse 1.0",
  blurb: "The original Happy Horse — a lower-cost route to the same look.",
  roles: ROLE_CAPS.frames!,
  settings: videoSettings({
    resolutions: ["720p", "1080p"],
    defaultResolution: "720p",
    minDuration: 3,
    maxDuration: 15,
    defaultDuration: 5,
    audio: false,
  }),
  price: { usd: 0.0988, unit: "second" },
};

export const orHailuo3: ModelEntry = {
  id: "or-hailuo-3",
  providerModel: "minimax/hailuo-3",
  provider: "openrouter",
  surface: "video",
  modes: VIDEO_MODES,
  label: "Hailuo 3",
  blurb: "MiniMax's Hailuo 3 — expressive motion and a strong first frame.",
  roles: ROLE_CAPS.frames!,
  settings: videoSettings({
    resolutions: ["2K"],
    minDuration: 5,
    maxDuration: 15,
    defaultDuration: 6,
  }),
  price: { usd: 0.13, unit: "second", note: "720p" },
};

export const orHailuo3Max: ModelEntry = {
  id: "or-hailuo-3-max",
  providerModel: "minimax/hailuo-3-max",
  provider: "openrouter",
  surface: "video",
  modes: VIDEO_MODES,
  label: "Hailuo 3 Max",
  blurb: "The Max tier — Hailuo's most controlled camera and subject motion.",
  roles: ROLE_CAPS.frames!,
  settings: videoSettings({
    resolutions: ["480p", "768p"],
    defaultResolution: "768p",
    minDuration: 5,
    maxDuration: 15,
    defaultDuration: 6,
    audio: false,
  }),
  price: { usd: 0.05, unit: "second" },
};

export const orHailuo23: ModelEntry = {
  id: "or-hailuo-2-3",
  providerModel: "minimax/hailuo-2.3",
  provider: "openrouter",
  surface: "video",
  modes: VIDEO_MODES,
  label: "Hailuo 2.3",
  blurb: "The 2.3 line — reliable character motion at a mid price.",
  roles: ROLE_CAPS.frames!,
  settings: videoSettings({
    resolutions: ["1080p"],
    durations: [6, 10],
    defaultDuration: 6,
    ratios: ratioValues(["16:9"]),
    audio: false,
  }),
  price: { usd: 0.0817, unit: "second", note: "720p" },
};

export const orGrokVideoLite: ModelEntry = {
  id: "or-grok-video-1-5-lite",
  providerModel: "x-ai/grok-imagine-video-1.5-lite",
  provider: "openrouter",
  surface: "video",
  modes: VIDEO_MODES,
  label: "Grok Video 1.5 Lite",
  blurb: "The cheapest moving picture on OpenRouter — quick drafts and loops.",
  roles: ROLE_CAPS.frames!,
  settings: videoSettings({
    resolutions: ["480p", "720p"],
    minDuration: 2,
    maxDuration: 8,
    defaultDuration: 5,
  }),
  price: { usd: 0.02, unit: "second" },
};

export const orGrokVideo15: ModelEntry = {
  id: "or-grok-video-1-5",
  providerModel: "x-ai/grok-imagine-video-1.5",
  provider: "openrouter",
  surface: "video",
  modes: VIDEO_MODES,
  label: "Grok Video 1.5",
  blurb: "Grok's 1.5 video model — sharper subjects, longer shots.",
  roles: ROLE_CAPS.frames!,
  settings: videoSettings({
    resolutions: ["480p", "720p", "1080p"],
    defaultResolution: "720p",
    minDuration: 1,
    maxDuration: 15,
    defaultDuration: 6,
  }),
  price: { usd: 0.08, unit: "second", note: "720p" },
};

export const orGrokVideo: ModelEntry = {
  id: "or-grok-video",
  providerModel: "x-ai/grok-imagine-video",
  provider: "openrouter",
  surface: "video",
  modes: VIDEO_MODES,
  label: "Grok Video",
  blurb: "The first Grok Imagine video model — fast, stylised, inexpensive.",
  roles: ROLE_CAPS.frames!,
  settings: videoSettings({
    resolutions: ["480p", "720p"],
    minDuration: 1,
    maxDuration: 15,
    defaultDuration: 6,
    audio: false,
  }),
  price: { usd: 0.05, unit: "second" },
};

export const orRunwayGen45: ModelEntry = {
  id: "or-runway-gen-4-5",
  providerModel: "runway/gen-4.5",
  provider: "openrouter",
  surface: "video",
  modes: VIDEO_MODES,
  label: "Runway Gen-4.5",
  blurb: "Runway's Gen-4.5 — art-directed motion with a strong first frame.",
  roles: ROLE_CAPS.frames!,
  settings: videoSettings({
    resolutions: ["720p"],
    minDuration: 2,
    maxDuration: 10,
    defaultDuration: 10,
    ratios: ratioValues(["16:9", "9:16"]),
    audio: false,
  }),
  price: { usd: 0.12, unit: "second", note: "720p" },
};

export const orRunwayAleph2: ModelEntry = {
  id: "or-runway-aleph-2",
  providerModel: "runway/aleph-2",
  provider: "openrouter",
  surface: "video",
  modes: EDIT_MODES,
  label: "Runway Aleph 2",
  blurb: "Prompt-driven video editing — relight, restyle or replace what is in the clip.",
  roles: { video: 1 },
  settings: {
    aspectRatio: baseRatio,
    duration: { type: "range", min: 3, max: 12, default: 5 },
  },
  price: { usd: 0.28, unit: "second" },
};

export const orFlux3Video: ModelEntry = {
  id: "or-flux-3-video",
  providerModel: "black-forest-labs/flux-3-video",
  provider: "openrouter",
  surface: "video",
  modes: VIDEO_MODES,
  label: "FLUX 3 Video",
  blurb: "Black Forest Labs' video model — crisp frames and controlled camera moves.",
  roles: ROLE_CAPS.frames!,
  settings: videoSettings({
    resolutions: ["720p", "1080p", "2K", "4K"],
    defaultResolution: "720p",
    minDuration: 5,
    maxDuration: 20,
    defaultDuration: 5,
  }),
  price: { usd: 0.17, unit: "second" },
};

export const orFluxVideoEdit: ModelEntry = {
  id: "or-flux-video-edit",
  providerModel: "black-forest-labs/flux-video-edit",
  provider: "openrouter",
  surface: "video",
  modes: EDIT_MODES,
  label: "FLUX Video Edit",
  blurb: "Rework a clip from a prompt — the cheapest way to change an existing shot.",
  roles: { video: 1 },
  /* FLUX Video Edit preserves the source clip's geometry and duration and
     rejects aspect_ratio/duration outright, so the panel stays empty. */
  settings: {},
  price: { usd: 0.15, unit: "video", note: "≈5s source" },
};

export const orFluxVideoUpscale: ModelEntry = {
  id: "or-flux-video-upscale",
  providerModel: "black-forest-labs/flux-video-upscale",
  provider: "openrouter",
  surface: "video",
  modes: EDIT_MODES,
  label: "FLUX Video Upscale",
  blurb: "Pull a finished clip up 1.5×–3× without regenerating it.",
  roles: { video: 1 },
  settings: {
    upscaleFactor: { type: "range", min: 1.5, max: 3, default: 2, step: 0.5 },
    creativity: { type: "boolean", default: false },
  },
  price: { usd: 0.035, unit: "megapixel-second" },
};

export const orMischief1: ModelEntry = {
  id: "or-mischief-1",
  providerModel: "tbc/mischief-1",
  provider: "openrouter",
  surface: "video",
  modes: START_MODES,
  label: "Mischief 1",
  blurb: "A tiny, playful model — the least expensive way to see a prompt move.",
  roles: ROLE_CAPS.frames!,
  settings: videoSettings({
    resolutions: ["480p", "720p"],
    durations: [3, 5],
    defaultDuration: 5,
    ratios: ratioValues(["16:9"]),
    audio: false,
  }),
  price: { usd: 0.005, unit: "second" },
};

export const orHeyGenVideo1: ModelEntry = {
  id: "or-heygen-video-1",
  providerModel: "heygen/heygen-video-1",
  provider: "openrouter",
  surface: "video",
  modes: START_MODES,
  label: "HeyGen Video 1",
  blurb: "Talking-head video from a portrait and a script.",
  roles: { start: 1, audio: 1 },
  settings: {
    aspectRatio: { type: "enum", values: ["16:9", "9:16", "1:1"], default: "16:9" },
    resolution: {
      type: "enum",
      values: ["480p", "768p", "1080p", "2K"],
      default: "1080p",
    },
  },
  price: { usd: 0.02, unit: "second" },
};

export const orHeyGenAvatar6Turbo: ModelEntry = {
  id: "or-heygen-avatar-6-turbo",
  providerModel: "heygen/heygen-avatar-6-turbo",
  provider: "openrouter",
  surface: "video",
  modes: START_MODES,
  label: "HeyGen Avatar 6 Turbo",
  blurb: "Fast avatar performance from one portrait — 1080p or 2K.",
  roles: { start: 1, audio: 1 },
  settings: {
    aspectRatio: { type: "enum", values: ["16:9", "9:16", "1:1"], default: "16:9" },
    resolution: { type: "enum", values: ["1080p", "2K"], default: "1080p" },
  },
  price: { usd: 0.05, unit: "second", note: "1080p" },
};

export const orHeyGenAvatar6: ModelEntry = {
  id: "or-heygen-avatar-6",
  providerModel: "heygen/heygen-avatar-6",
  provider: "openrouter",
  surface: "video",
  modes: START_MODES,
  label: "HeyGen Avatar 6",
  blurb: "HeyGen's full avatar model — more expression than Turbo at 2× the rate.",
  roles: { start: 1, audio: 1 },
  settings: {
    aspectRatio: { type: "enum", values: ["16:9", "9:16", "1:1"], default: "16:9" },
    resolution: { type: "enum", values: ["1080p", "2K"], default: "1080p" },
  },
  price: { usd: 0.1, unit: "second", note: "1080p" },
};

export const orHeyGenAvatarIV: ModelEntry = {
  id: "or-heygen-avatar-iv",
  providerModel: "heygen/avatar-iv",
  provider: "openrouter",
  surface: "video",
  modes: START_MODES,
  label: "HeyGen Avatar IV",
  blurb: "The previous avatar generation — dependable lip-sync from a still.",
  roles: { start: 1, audio: 1 },
  settings: {
    aspectRatio: { type: "enum", values: ["16:9", "9:16", "1:1"], default: "16:9" },
    resolution: { type: "enum", values: ["1080p"], default: "1080p" },
  },
  price: { usd: 0.05, unit: "second" },
};

/* ------------------------------------------------------------------ */
/* OpenRouter image                                                    */
/* ------------------------------------------------------------------ */

function imageModel(
  entry: Omit<ModelEntry, "surface" | "modes" | "roles" | "settings"> & {
    roles?: Partial<Record<MediaRole, number>>;
    settings?: ModelEntry["settings"];
  },
): ModelEntry {
  return {
    ...entry,
    surface: "image",
    modes: IMAGE_MODES,
    roles: entry.roles ?? ROLE_CAPS.character!,
    settings: entry.settings ?? imageSettings,
  };
}

export const orNanoBanana21: ModelEntry = imageModel({
  id: "or-nano-banana-2-1",
  providerModel: "google/gemini-nano-banana-2.1",
  provider: "openrouter",
  label: "Nano Banana 2.1",
  blurb: "Character and still-image studio. Up to 8 references in, one finished image out.",
  price: { usd: 0.03, unit: "image" },
});

export const orGemini31FlashLiteImage: ModelEntry = imageModel({
  id: "or-gemini-3-1-flash-lite-image",
  providerModel: "google/gemini-3.1-flash-lite-image",
  provider: "openrouter",
  label: "Nano Banana 2 Lite",
  blurb: "The cheapest Google image model — drafts, thumbnails and quick variations.",
  price: { usd: 0.03, unit: "image" },
});

export const orGemini31FlashImage: ModelEntry = imageModel({
  id: "or-gemini-3-1-flash-image",
  providerModel: "google/gemini-3.1-flash-image",
  provider: "openrouter",
  label: "Nano Banana 2",
  blurb: "The balanced Google image model — sharp text, good likeness, fast.",
  price: { usd: 0.06, unit: "image" },
});

export const orGemini3ProImage: ModelEntry = imageModel({
  id: "or-gemini-3-pro-image",
  providerModel: "google/gemini-3-pro-image",
  provider: "openrouter",
  label: "Nano Banana Pro",
  blurb: "Google's top image model — the most faithful references and typography.",
  price: { usd: 0.12, unit: "image" },
});

export const orGemini25FlashImage: ModelEntry = imageModel({
  id: "or-gemini-2-5-flash-image",
  providerModel: "google/gemini-2.5-flash-image",
  provider: "openrouter",
  label: "Gemini 2.5 Flash Image",
  blurb: "The 2.5 line — familiar character edits at a low price.",
  price: { usd: 0.03, unit: "image" },
});

export const orGpt5ImageMini: ModelEntry = imageModel({
  id: "or-gpt-5-image-mini",
  providerModel: "openai/gpt-5-image-mini",
  provider: "openrouter",
  label: "GPT-5 Image Mini",
  blurb: "OpenAI's small image model — the cheapest image unit in the catalog.",
  price: { usd: 0.008, unit: "image" },
});

export const orGpt5Image: ModelEntry = imageModel({
  id: "or-gpt-5-image",
  providerModel: "openai/gpt-5-image",
  provider: "openrouter",
  label: "GPT-5 Image",
  blurb: "OpenAI's full image model — strong instruction following and text.",
  price: { usd: 0.04, unit: "image" },
});

export const orGpt54Image2: ModelEntry = imageModel({
  id: "or-gpt-5-4-image-2",
  providerModel: "openai/gpt-5.4-image-2",
  provider: "openrouter",
  label: "GPT-5.4 Image 2",
  blurb: "The newest OpenAI image model — precise edits and dense detail.",
  price: { usd: 0.03, unit: "image" },
});

/* OpenRouter rejects real-person inputs on several video/image models unless
   the face was produced by Seedream 5.5 or 5.0 Lite and passed on unmodified.
   These two entries make that supported workflow available in the picker. */
export const orSeedream55: ModelEntry = imageModel({
  id: "or-seedream-5-5",
  providerModel: "bytedance-seed/seedream-5-5",
  provider: "openrouter",
  label: "Seedream 5.5",
  blurb: "ByteDance portrait and edit model — generate a cleared face here, then reuse it as a video reference.",
  roles: { reference: 10 },
  settings: {
    ...imageSettings,
    resolution: { type: "enum", values: ["1K", "1.5K", "2K"], default: "1K" },
    outputFormat: { type: "enum", values: ["png", "jpeg"], default: "png" },
  },
  price: { usd: 0.02, unit: "image", note: "1K" },
});

export const orSeedream50Lite: ModelEntry = imageModel({
  id: "or-seedream-5-0-lite",
  providerModel: "bytedance-seed/seedream-5-0-lite",
  provider: "openrouter",
  label: "Seedream 5.0 Lite",
  blurb: "Higher-resolution Seedream portraits, up to 14 references — also accepted for face-cleared references.",
  roles: { reference: 14 },
  settings: {
    ...imageSettings,
    resolution: { type: "enum", values: ["2K", "4K"], default: "2K" },
    outputFormat: { type: "enum", values: ["png", "jpeg"], default: "png" },
  },
  price: { usd: 0.035, unit: "image", note: "2K" },
});

/* ------------------------------------------------------------------ */
/* OpenRouter catalog ends here.                                       */
/* ------------------------------------------------------------------ */

export const ALL_MODELS: readonly ModelEntry[] = [
  orSeedanceMini,
  orSeedanceFast,
  orSeedance,
  orSeedance25Flash,
  orSeedance25,
  orVeo31Lite,
  orVeo31Fast,
  orVeo31,
  orGeminiOmni12,
  orGeminiOmni11,
  orWan30,
  orWan30Prime,
  orHappyHorse11,
  orHappyHorse10,
  orHailuo3,
  orHailuo3Max,
  orHailuo23,
  orGrokVideoLite,
  orGrokVideo15,
  orGrokVideo,
  orRunwayGen45,
  orRunwayAleph2,
  orFlux3Video,
  orFluxVideoEdit,
  orFluxVideoUpscale,
  orMischief1,
  orHeyGenVideo1,
  orHeyGenAvatar6Turbo,
  orHeyGenAvatar6,
  orHeyGenAvatarIV,
  orNanoBanana21,
  orGemini31FlashLiteImage,
  orGemini31FlashImage,
  orGemini3ProImage,
  orGemini25FlashImage,
  orGpt5ImageMini,
  orGpt5Image,
  orGpt54Image2,
  orSeedream55,
  orSeedream50Lite,
];

/* OpenRouter first: the studio opens on a cheap video model that exists on the
   primary provider. */
export const DEFAULT_MODEL = "or-seedance-2-mini";
export const DEFAULT_MODES: readonly Mode[] = ["text-to-video", "text-to-image"];

const MODE_ORDER: Record<Mode, number> = {
  "text-to-video": 0,
  "image-to-video": 1,
  "video-to-video": 2,
  "text-to-image": 3,
};

export function getModel(id: string): ModelEntry {
  const model = ALL_MODELS.find((entry) => entry.id === id);
  if (!model) throw new Error(`Unknown model: ${id}`);
  return model;
}

/* filter-ready views of the catalog */
export function providers(): readonly Provider[] {
  return [...new Set(ALL_MODELS.map((model) => model.provider))];
}

export function modes(): readonly Mode[] {
  return [...new Set(ALL_MODELS.flatMap((model) => model.modes))].sort(
    (a, b) => MODE_ORDER[a] - MODE_ORDER[b],
  );
}

export function modesForSurface(surface: Surface): readonly Mode[] {
  return modes().filter((mode) =>
    surface === "image" ? mode === "text-to-image" : mode !== "text-to-image",
  );
}

export function modelsFor(filters?: {
  provider?: Provider | "all";
  mode?: Mode | "all";
  surface?: Surface;
}): ModelEntry[] {
  return ALL_MODELS.filter(
    (model) =>
      (filters?.provider
        ? filters.provider === "all" || model.provider === filters.provider
        : true) &&
      (filters?.mode ? filters.mode === "all" || model.modes.includes(filters.mode) : true) &&
      (filters?.surface ? model.surface === filters.surface : true),
  ).sort((a, b) => ALL_MODELS.indexOf(a) - ALL_MODELS.indexOf(b));
}
