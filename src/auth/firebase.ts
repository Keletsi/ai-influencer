import { getApp, getApps, initializeApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as firebaseSdkSignOut,
  type Auth,
  type User,
} from "firebase/auth";

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  storageBucket: string;
  messagingSenderId: string;
}

type FirebaseConfigKey = keyof FirebaseWebConfig;

export const FIREBASE_CONFIG_KEYS: readonly FirebaseConfigKey[] = [
  "apiKey",
  "authDomain",
  "projectId",
  "appId",
  "storageBucket",
  "messagingSenderId",
];

export class FirebaseAuthError extends Error {
  readonly code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.name = "FirebaseAuthError";
    this.code = code;
  }
}

function readFirebaseConfig(): FirebaseWebConfig {
  const env = import.meta.env;
  return {
    apiKey: env.VITE_FIREBASE_API_KEY ?? "",
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN ?? "",
    projectId: env.VITE_FIREBASE_PROJECT_ID ?? "",
    appId: env.VITE_FIREBASE_APP_ID ?? "",
    storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET ?? "",
    messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID ?? "",
  };
}

export function findMissingFirebaseConfigKeys(
  config: Partial<FirebaseWebConfig>,
): FirebaseConfigKey[] {
  return FIREBASE_CONFIG_KEYS.filter((key) => {
    const value = config[key];
    return typeof value !== "string" || value.trim().length === 0;
  });
}

export function getFirebaseConfigurationError(
  config: Partial<FirebaseWebConfig> = readFirebaseConfig(),
): string | null {
  const missing = findMissingFirebaseConfigKeys(config);
  if (missing.length === 0) return null;

  const names = missing.map((key) => `VITE_FIREBASE_${key.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()}`);
  return `Google sign-in is not configured yet. Add the public Firebase web settings: ${names.join(", ")}.`;
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return undefined;
  }
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

export function getFirebaseErrorMessage(error: unknown): string {
  if (error instanceof FirebaseAuthError) return error.message;

  switch (errorCode(error)) {
    case "auth/operation-not-allowed":
      return "Google sign-in is disabled for this Firebase project. Enable Google in Firebase Authentication and try again.";
    case "auth/unauthorized-domain":
      return "This website domain is not authorized for Google sign-in. Add it to Firebase Authentication’s authorized domains and try again.";
    case "auth/popup-blocked":
      return "Your browser blocked the Google sign-in popup. Allow popups for this site and try again.";
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
      return "The Google sign-in window was closed before sign-in finished. Please try again.";
    case "auth/network-request-failed":
      return "Could not connect to Google sign-in. Check your internet connection and try again.";
    case "auth/invalid-api-key":
    case "auth/api-key-not-valid":
    case "auth/configuration-not-found":
    case "auth/invalid-project-id":
      return "Google sign-in is not configured correctly. Check the site’s public Firebase web configuration.";
    case "auth/user-disabled":
      return "This Google account has been disabled. Contact support for help restoring access.";
    case "auth/account-exists-with-different-credential":
      return "An account already exists with a different sign-in method. Try the provider you used previously.";
    case "auth/too-many-requests":
      return "Too many sign-in attempts. Please wait a moment and try again.";
    case "auth/web-storage-unsupported":
      return "This browser cannot save the sign-in session. Enable browser storage or try a different browser.";
    case "auth/timeout":
      return "Google sign-in timed out. Please try again.";
    default:
      return "Google sign-in could not be completed. Please try again.";
  }
}

function asFirebaseAuthError(error: unknown): FirebaseAuthError {
  if (error instanceof FirebaseAuthError) return error;
  return new FirebaseAuthError(getFirebaseErrorMessage(error), errorCode(error));
}

let cachedAuth: Auth | null = null;

/** Lazily initializes Firebase so a missing web config shows a friendly UI error. */
export function getFirebaseAuth(): Auth {
  if (cachedAuth) return cachedAuth;

  const config = readFirebaseConfig();
  const configurationError = getFirebaseConfigurationError(config);
  if (configurationError) {
    throw new FirebaseAuthError(configurationError, "auth/configuration-not-found");
  }

  try {
    const app = getApps().length > 0 ? getApp() : initializeApp(config);
    cachedAuth = getAuth(app);
    return cachedAuth;
  } catch (error) {
    throw asFirebaseAuthError(error);
  }
}

export function createGoogleAuthProvider(): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  return provider;
}

export async function signInWithGooglePopup(): Promise<User> {
  try {
    const credential = await signInWithPopup(getFirebaseAuth(), createGoogleAuthProvider());
    return credential.user;
  } catch (error) {
    throw asFirebaseAuthError(error);
  }
}

export async function getFirebaseIdToken(user: User): Promise<string> {
  try {
    return await user.getIdToken();
  } catch (error) {
    throw asFirebaseAuthError(error);
  }
}

export async function firebaseSignOut(): Promise<void> {
  // There is no Firebase browser session to clear when the public config is absent.
  if (getFirebaseConfigurationError()) return;

  try {
    await firebaseSdkSignOut(getFirebaseAuth());
  } catch (error) {
    throw asFirebaseAuthError(error);
  }
}
