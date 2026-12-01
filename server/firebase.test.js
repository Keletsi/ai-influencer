import { describe, expect, it } from "vitest";

import { getFirebaseStatus } from "./firebase.js";

const credential = {
  project_id: "auth-only-test",
  client_email: "never-expose-this@example.test",
  private_key: "never-expose-this-private-key",
};

describe("Firebase Admin safe status", () => {
  it("accepts raw service account JSON and exposes only configured/projectId", () => {
    const status = getFirebaseStatus({
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify(credential),
    });

    expect(status).toEqual({ configured: true, projectId: "auth-only-test" });
    expect(JSON.stringify(status)).not.toContain(credential.client_email);
    expect(JSON.stringify(status)).not.toContain(credential.private_key);
  });

  it("accepts base64-encoded service account JSON", () => {
    const encoded = Buffer.from(JSON.stringify(credential), "utf8").toString("base64");
    expect(getFirebaseStatus({ FIREBASE_SERVICE_ACCOUNT_JSON: encoded })).toEqual({
      configured: true,
      projectId: "auth-only-test",
    });
  });

  it("gives JSON precedence over an invalid file path", () => {
    expect(
      getFirebaseStatus({
        FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify(credential),
        FIREBASE_SERVICE_ACCOUNT: "does-not-exist.json",
      }),
    ).toEqual({ configured: true, projectId: "auth-only-test" });
  });

  it("fails closed on malformed JSON without echoing credential contents", () => {
    const secret = "malformed-secret-value";
    expect(getFirebaseStatus({ FIREBASE_SERVICE_ACCOUNT_JSON: secret })).toEqual({
      configured: false,
      projectId: null,
    });
  });
});
