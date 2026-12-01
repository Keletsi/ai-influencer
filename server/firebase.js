import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import admin from "firebase-admin";

const sdk = admin.default;

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_SERVICE_ACCOUNT_PATH = path.join(PROJECT_ROOT, "secrets", "serviceAccount.json");

let adminApp = null;

export class FirebaseConfigurationError extends Error {
  constructor(message) {
    super(message);
    this.name = "FirebaseConfigurationError";
    this.code = "FIREBASE_NOT_CONFIGURED";
  }
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function invalidCredentials(source) {
  return new FirebaseConfigurationError(
    `Firebase credentials from ${source} are invalid. Expected a service account JSON object with project_id, client_email, and private_key.`,
  );
}

function parseServiceAccount(text, source) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalidCredentials(source);
  }

  if (
    !isRecord(value) ||
    typeof value.project_id !== "string" ||
    !value.project_id.trim() ||
    typeof value.client_email !== "string" ||
    !value.client_email.trim() ||
    typeof value.private_key !== "string" ||
    !value.private_key.trim()
  ) {
    throw invalidCredentials(source);
  }

  return value;
}

function parseJsonEnvironment(raw, source) {
  const value = raw.trim();
  if (value.startsWith("{")) return parseServiceAccount(value, source);

  try {
    const decoded = Buffer.from(value, "base64").toString("utf8").trim();
    if (!decoded.startsWith("{")) throw invalidCredentials(source);
    return parseServiceAccount(decoded, source);
  } catch (error) {
    if (error instanceof FirebaseConfigurationError) throw error;
    throw invalidCredentials(source);
  }
}

function readServiceAccountFile(filename, source) {
  let text;
  try {
    text = fs.readFileSync(filename, "utf8");
  } catch {
    throw new FirebaseConfigurationError(
      `Firebase credentials from ${source} could not be read. Check the configured service account file.`,
    );
  }
  return parseServiceAccount(text, source);
}

function loadServiceAccount(env = process.env) {
  const rawJson = env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (typeof rawJson === "string" && rawJson.trim()) {
    return {
      account: parseJsonEnvironment(rawJson, "FIREBASE_SERVICE_ACCOUNT_JSON"),
      source: "FIREBASE_SERVICE_ACCOUNT_JSON",
    };
  }

  const configuredPath = env.FIREBASE_SERVICE_ACCOUNT;
  if (typeof configuredPath === "string" && configuredPath.trim()) {
    const filename = path.isAbsolute(configuredPath.trim())
      ? configuredPath.trim()
      : path.resolve(PROJECT_ROOT, configuredPath.trim());
    return {
      account: readServiceAccountFile(filename, "FIREBASE_SERVICE_ACCOUNT"),
      source: "FIREBASE_SERVICE_ACCOUNT",
    };
  }

  if (fs.existsSync(DEFAULT_SERVICE_ACCOUNT_PATH)) {
    return {
      account: readServiceAccountFile(DEFAULT_SERVICE_ACCOUNT_PATH, "secrets/serviceAccount.json"),
      source: "secrets/serviceAccount.json",
    };
  }

  throw new FirebaseConfigurationError(
    "Firebase Admin is not configured. Set FIREBASE_SERVICE_ACCOUNT_JSON, set FIREBASE_SERVICE_ACCOUNT to a service account file, or provide secrets/serviceAccount.json.",
  );
}

/**
 * Returns only non-secret configuration state. Credential objects never leave
 * this module's internal initialization path.
 */
export function getFirebaseStatus(env = process.env) {
  try {
    const { account } = loadServiceAccount(env);
    return { configured: true, projectId: account.project_id.trim() };
  } catch {
    return { configured: false, projectId: null };
  }
}

/** Lazily initializes Admin so importing auth helpers does not require secrets. */
export function getAdminApp() {
  if (adminApp) return adminApp;

  const { account } = loadServiceAccount();
  const projectId = account.project_id.trim();
  try {
    adminApp =
      sdk.apps.find((app) => app.name === projectId) ??
      sdk.initializeApp(
        {
          credential: sdk.credential.cert(account),
          projectId,
        },
        projectId,
      );
    return adminApp;
  } catch {
    throw new FirebaseConfigurationError(
      "Firebase Admin could not initialize with the configured service account. Check the credential source and restart the server.",
    );
  }
}

export function getFirebaseAuth() {
  return sdk.auth(getAdminApp());
}

export function getFirestore() {
  return sdk.firestore(getAdminApp());
}
