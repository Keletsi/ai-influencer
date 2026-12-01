import { describe, expect, it } from "vitest";

import {
  findMissingFirebaseConfigKeys,
  getFirebaseConfigurationError,
  getFirebaseErrorMessage,
  isEmbeddedBrowser,
  prefersRedirectSignIn,
  shouldFallBackToRedirect,
  type FirebaseWebConfig,
} from "./firebase";

const completeConfig: FirebaseWebConfig = {
  apiKey: "public-test-key",
  authDomain: "example.firebaseapp.com",
  projectId: "example-project",
  appId: "example-app",
  storageBucket: "example.appspot.com",
  messagingSenderId: "123456789",
};

describe("Firebase web configuration", () => {
  it("accepts a complete public web config", () => {
    expect(findMissingFirebaseConfigKeys(completeConfig)).toEqual([]);
    expect(getFirebaseConfigurationError(completeConfig)).toBeNull();
  });

  it("reports missing variable names without exposing configured values", () => {
    const error = getFirebaseConfigurationError({
      ...completeConfig,
      apiKey: "do-not-print-this-value",
      authDomain: " ",
      appId: "",
    });

    expect(error).toContain("VITE_FIREBASE_AUTH_DOMAIN");
    expect(error).toContain("VITE_FIREBASE_APP_ID");
    expect(error).not.toContain("do-not-print-this-value");
    expect(error).not.toContain(completeConfig.projectId);
  });
});

describe("Firebase auth error messages", () => {
  it.each([
    ["auth/operation-not-allowed", "disabled"],
    ["auth/unauthorized-domain", "authorized"],
    ["auth/popup-blocked", "popup"],
    ["auth/popup-closed-by-user", "closed"],
    ["auth/network-request-failed", "internet connection"],
    ["auth/configuration-not-found", "not configured"],
  ])("turns %s into actionable copy", (code, expectedText) => {
    expect(getFirebaseErrorMessage({ code })).toContain(expectedText);
  });

  it("does not expose raw Firebase error messages", () => {
    const message = getFirebaseErrorMessage({
      code: "auth/internal-error",
      message: "internal provider detail",
    });
    expect(message).not.toContain("internal provider detail");
  });
});

describe("sign-in environment", () => {
  it("sends iPhones and iPads to the redirect flow", () => {
    expect(prefersRedirectSignIn({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)" })).toBe(true);
    expect(prefersRedirectSignIn({ userAgent: "Mozilla/5.0 (iPad; CPU OS 18_0)" })).toBe(true);
    // iPadOS 13+ masquerades as a desktop Mac.
    expect(
      prefersRedirectSignIn({ userAgent: "Mozilla/5.0 (Macintosh)", platform: "MacIntel", maxTouchPoints: 5 }),
    ).toBe(true);
  });

  it("keeps the popup on desktop and Android Chrome", () => {
    expect(prefersRedirectSignIn({ userAgent: "Mozilla/5.0 (Macintosh)", platform: "MacIntel" })).toBe(false);
    expect(
      prefersRedirectSignIn({ userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/130", platform: "Linux armv8l" }),
    ).toBe(false);
  });

  it("redirects home-screen apps, where popups are refused", () => {
    expect(prefersRedirectSignIn({ userAgent: "Mozilla/5.0 (Linux; Android 14)", displayModeStandalone: true })).toBe(
      true,
    );
  });

  it("recognises the in-app browsers Google blocks", () => {
    expect(isEmbeddedBrowser({ userAgent: "Mozilla/5.0 Instagram 320" })).toBe(true);
    expect(isEmbeddedBrowser({ userAgent: "Mozilla/5.0 [FBAN/FBIOS;FBAV/400]" })).toBe(true);
    expect(isEmbeddedBrowser({ userAgent: "Mozilla/5.0 (Linux; Android 14; wv) Chrome/110" })).toBe(true);
    expect(isEmbeddedBrowser({ userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/130" })).toBe(false);
  });

  it("only retries popup errors that the redirect flow can solve", () => {
    expect(shouldFallBackToRedirect({ code: "auth/popup-blocked" })).toBe(true);
    expect(shouldFallBackToRedirect({ code: "auth/operation-not-supported-in-this-environment" })).toBe(true);
    expect(shouldFallBackToRedirect({ code: "auth/unauthorized-domain" })).toBe(false);
    expect(shouldFallBackToRedirect(new Error("network"))).toBe(false);
  });
});
