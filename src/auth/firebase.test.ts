import { describe, expect, it } from "vitest";

import {
  findMissingFirebaseConfigKeys,
  getFirebaseConfigurationError,
  getFirebaseErrorMessage,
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
