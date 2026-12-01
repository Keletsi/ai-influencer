export class MissingCredentialsError extends Error {
  constructor() {
    super("Missing provider key");
    this.name = "MissingCredentialsError";
  }
}

/**
 * BYOK credentials live in localStorage, so every request from the studio
 * carries them and the server never needs to keep an operator key. Server
 * .env values remain the fallback for people who run with a key there.
 */
export interface Credentials {
  openrouterKey: string;
}

const STORAGE_KEY = "motionstudio.credentials.v1";

/* The motion-transfer page shipped first and stored its key under this name.
   It is read once and adopted, so a key pasted on either page unlocks both. */
const LEGACY_OPENROUTER_KEY = "ai-influencer-openrouter-key";

/** Fired on window whenever a credential is saved or removed, so either page
    can refresh its provider status without polling. */
export const CREDENTIALS_CHANGED_EVENT = "ai-influencer:api-key-changed";

const EMPTY: Credentials = {
  openrouterKey: "",
};

function parse(raw: string | null): Credentials {
  if (!raw) return { ...EMPTY };
  try {
    const parsed = JSON.parse(raw) as Partial<Credentials>;
    return { ...EMPTY, ...pick(parsed) };
  } catch {
    return { ...EMPTY };
  }
}

function pick(value: Partial<Credentials>): Partial<Credentials> {
  const out: Partial<Credentials> = {};
  for (const key of Object.keys(EMPTY) as Array<keyof Credentials>) {
    const v = value[key];
    if (typeof v === "string") out[key] = v.trim();
  }
  return out;
}

function adoptLegacyKey(): string {
  try {
    const legacy = window.localStorage.getItem(LEGACY_OPENROUTER_KEY);
    return typeof legacy === "string" ? legacy.trim() : "";
  } catch {
    return "";
  }
}

export function loadCredentials(): Credentials {
  try {
    const stored = parse(window.localStorage.getItem(STORAGE_KEY));
    if (stored.openrouterKey) return stored;
    const legacy = adoptLegacyKey();
    return legacy ? { ...stored, openrouterKey: legacy } : stored;
  } catch {
    return { ...EMPTY };
  }
}

function announce(): void {
  try {
    window.dispatchEvent(new Event(CREDENTIALS_CHANGED_EVENT));
  } catch {
    /* server-side rendering or a denied window */
  }
}

export function saveCredentials(patch: Partial<Credentials>): void {
  try {
    const merged = { ...loadCredentials(), ...pick(patch) };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
  } catch {
    /* private mode / denied storage — keys then come from .env */
  }
  announce();
}

export function clearCredentials(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
  announce();
}

export function hasAnyCredentials(creds: Credentials = loadCredentials()): boolean {
  return creds.openrouterKey !== "";
}

/** The headers the server reads for an admin-only browser key. */
export function credentialHeaders(creds: Credentials = loadCredentials()): Record<string, string> {
  const headers: Record<string, string> = {};
  if (creds.openrouterKey) headers["x-openrouter-key"] = creds.openrouterKey;
  return headers;
}
