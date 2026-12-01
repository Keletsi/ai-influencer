export type Surface = "image" | "video";
export type Provider = "openrouter";

/** The job the visitor is asking for. A model can serve several modes. */
export type Mode = "text-to-image" | "text-to-video" | "image-to-video" | "video-to-video";

export type MediaRole = "start" | "end" | "reference" | "video" | "audio";

export type MediaItem = {
  id: string;
  url: string;
  role: MediaRole;
};

export type SettingField =
  | { type: "enum"; values: readonly string[]; default: string }
  | { type: "number-enum"; values: readonly number[]; default: number }
  | { type: "range"; min: number; max: number; default: number; step?: number }
  | { type: "boolean"; default: boolean };

/** What one unit of a model costs upstream, in US dollars. */
export type PriceUnit = "second" | "image" | "megapixel-second" | "video";

export type ModelPrice = {
  usd: number;
  unit: PriceUnit;
  /** What the "from" price refers to, e.g. "720p" or "per image". */
  note?: string;
};

export type ModelEntry = {
  /** Local studio id, the value the picker and the plane carry. */
  id: string;
  /** Upstream model id on the provider's side. */
  providerModel: string;
  provider: Provider;
  surface: Surface;
  /** Every job this model can pull. The picker filters on these. */
  modes: readonly Mode[];
  label: string;
  blurb: string;
  roles: Partial<Record<MediaRole, number>>;
  settings: Record<string, SettingField>;
  /** Cheapest advertised upstream price, in USD. Absent when unknown. */
  price?: ModelPrice;
};

export type GenerationPlane = {
  model: string;
  /** Upstream id and provider are carried so the server never has to keep a
      second copy of the catalog. Older clients may omit them. */
  provider?: Provider;
  providerModel?: string;
  surface?: Surface;
  mode?: Mode;
  prompt: { text: string };
  media: Partial<Record<MediaRole, MediaItem[]>>;
  settings: Record<string, unknown>;
};
