/**
 * Live .env provider credentials.
 *
 * `dotenv.config()` only runs once at boot. Rotating OPENROUTER_API_KEY in
 * .env therefore used to leave the running process on the old key: vite only
 * restarts its own middleware, not the Node server. Every provider-key read
 * goes through `refreshEnvFile()` so a saved key takes effect on the next
 * request without a manual restart.
 *
 * Precedence: a variable someone set in-process (a test, or a real environment
 * variable) always wins over the file. Only values this module itself loaded
 * are replaced when .env changes.
 */
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";

/* PORT/NODE_ENV belong to the process that is already listening; reloading
   them from .env would advertise a URL the server is not bound to. */
const SKIP = new Set(["PORT", "NODE_ENV"]);

let watchedFile = "";
let lastMtime = -1;
/** The value this module last loaded from .env, per variable. */
let applied = new Map();

function readEnv(file) {
  return dotenv.parse(fs.readFileSync(file));
}

/**
 * Re-read .env when its mtime changed. Returns true when values were applied.
 * Missing files are ignored so a deployment without .env keeps working.
 */
export function refreshEnvFile(file = path.resolve(process.cwd(), ".env")) {
  try {
    const stat = fs.statSync(file);
    if (file !== watchedFile) {
      /* First look at this file. Boot-time dotenv already loaded it, so the
         file is the baseline; only fill in variables nothing else defined. */
      watchedFile = file;
      lastMtime = stat.mtimeMs;
      applied = new Map(Object.entries(readEnv(file)));
      let filled = false;
      for (const [name, value] of applied) {
        if (SKIP.has(name)) continue;
        if (process.env[name] === undefined) {
          process.env[name] = value;
          filled = true;
        }
      }
      return filled;
    }

    if (stat.mtimeMs === lastMtime) return false;
    const parsed = readEnv(file);
    lastMtime = stat.mtimeMs;
    let changed = false;
    for (const [name, value] of Object.entries(parsed)) {
      if (SKIP.has(name)) continue;
      const current = process.env[name];
      /* Someone overrode this variable in-process; their value wins. */
      if (current !== undefined && current !== applied.get(name)) continue;
      if (current !== value) {
        process.env[name] = value;
        changed = true;
      }
      applied.set(name, value);
    }
    return changed;
  } catch {
    return false;
  }
}

/** Non-secret hint so the admin can confirm which key the server loaded. */
export function keyFingerprint(key) {
  if (typeof key !== "string") return null;
  const clean = key.trim();
  if (clean.length < 12) return null;
  return `${clean.slice(0, 10)}…${clean.slice(-4)}`;
}
