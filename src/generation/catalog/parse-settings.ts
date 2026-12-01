import type { ModelEntry } from "./types";

export function parseSettings(
  model: ModelEntry,
  raw: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(model.settings)) {
    const value = raw[key];
    if (field.type === "enum") {
      const picked = typeof value === "string" ? value : field.default;
      /* Persisted settings outlive catalog edits (a removed resolution, a
         tightened duration list). Repair rather than block the press. */
      out[key] = field.values.includes(picked) ? picked : field.default;
      continue;
    }
    if (field.type === "number-enum") {
      const picked = typeof value === "number" ? value : field.default;
      out[key] = field.values.includes(picked) ? picked : field.default;
      continue;
    }
    if (field.type === "range") {
      const picked = typeof value === "number" ? value : field.default;
      out[key] = picked >= field.min && picked <= field.max ? picked : field.default;
      continue;
    }
    out[key] = typeof value === "boolean" ? value : field.default;
  }
  return out;
}
