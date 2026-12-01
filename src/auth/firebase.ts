import { getApp, getApps, initializeApp } from "firebase/app";
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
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
    case "auth/operation-not-supported-in-this-environment":
      return "This browser cannot open the Google sign-in window. Open this site in Chrome or Safari and try again.";
    case "auth/redirect-cancelled-by-user":
      return "The Google sign-in was cancelled before it finished. Please try again.";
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

export interface SignInEnvironment {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
  standalone?: boolean;
  displayModeStandalone?: boolean;
}

function readSignInEnvironment(): SignInEnvironment {
  if (typeof window === "undefined") return { userAgent: "" };
  const navigatorRef = window.navigator;
  return {
    userAgent: navigatorRef?.userAgent ?? "",
    platform: navigatorRef?.platform,
    maxTouchPoints: navigatorRef?.maxTouchPoints,
    standalone: (navigatorRef as Navigator & { standalone?: boolean })?.standalone === true,
    displayModeStandalone:
      typeof window.matchMedia === "function"
        ? window.matchMedia("(display-mode: standalone)").matches
        : false,
  };
}

/**
 * Popups are unreliable on iOS (and refused outright for home-screen apps),
 * where Firebase recommends the redirect flow instead. Android Chrome and
 * desktop browsers keep the popup, which avoids a full page reload.
 */
export function prefersRedirectSignIn(environment: SignInEnvironment = readSignInEnvironment()): boolean {
  const userAgent = environment.userAgent ?? "";
  if (/iPhone|iPad|iPod/i.test(userAgent)) return true;
  // iPadOS 13+ reports a desktop Mac user agent, distinguished by touch input.
  if (environment.platform === "MacIntel" && (environment.maxTouchPoints ?? 0) > 1) return true;
  return environment.standalone === true || environment.displayModeStandalone === true;
}

/** Facebook, Instagram, TikTok and similar in-app browsers refuse Google OAuth. */
export function isEmbeddedBrowser(environment: SignInEnvironment = readSignInEnvironment()): boolean {
  const userAgent = environment.userAgent ?? "";
  if (/FBAN|FBAV|Instagram|TikTok|musical_ly|Snapchat|LinkedInApp|Line\//i.test(userAgent)) {
    return true;
  }
  return /; wv\)/i.test(userAgent) && /\bAndroid\b/i.test(userAgent);
}

export const EMBEDDED_BROWSER_SIGN_IN_MESSAGE =
  "Google sign-in cannot open inside this app's built-in browser. Open this site in Safari or Chrome (tap the menu, then “Open in browser”) and sign in there.";

/** Popup failures that are worth retrying with the redirect flow. */
export function shouldFallBackToRedirect(error: unknown): boolean {
  const code = errorCode(error);
  return (
    code === "auth/popup-blocked" ||
    code === "auth/operation-not-supported-in-this-environment" ||
    code === "auth/web-storage-unsupported"
  );
}

export async function signInWithGooglePopup(): Promise<User> {
  try {
    const credential = await signInWithPopup(getFirebaseAuth(), createGoogleAuthProvider());
    return credential.user;
  } catch (error) {
    throw asFirebaseAuthError(error);
  }
}

export async function signInWithGoogleRedirect(): Promise<void> {
  try {
    await signInWithRedirect(getFirebaseAuth(), createGoogleAuthProvider());
  } catch (error) {
    throw asFirebaseAuthError(error);
  }
}

/**
 * Completes a redirect sign-in that returned to this page. Resolves to `null`
 * for an ordinary page load with no pending redirect.
 */
export async function consumeGoogleRedirectResult(): Promise<User | null> {
  if (getFirebaseConfigurationError()) return null;

  try {
    const credential = await getRedirectResult(getFirebaseAuth());
    return credential?.user ?? null;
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
