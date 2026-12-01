import { describe, expect, it } from "vitest";

import { needsFrameFallback, withStoryboardFallback } from "./video-fallback.js";

const localPlane = {
  prompt: "follow the driver clip",
  media: { video: [{ id: "v1", role: "video", url: "/api/uploads/file/driver.mp4" }] },
  settings: {},
};

describe("needsFrameFallback", () => {
  it("only activates for local uploads without PUBLIC_URL", () => {
    expect(needsFrameFallback(localPlane.media, "")).toBe(true);
    expect(needsFrameFallback(localPlane.media, "https://app.example.test")).toBe(false);
    expect(needsFrameFallback({ video: [{ url: "https://cdn.example.test/driver.mp4" }] }, "")).toBe(false);
    expect(needsFrameFallback({}, "")).toBe(false);
  });
});

describe("withStoryboardFallback", () => {
  it("does not touch requests that already have a public origin", async () => {
    const result = await withStoryboardFallback(localPlane, {
      publicUrl: "https://app.example.test",
      findUpload: () => {
        throw new Error("must not read the file");
      },
      workDir: "unused",
    });
    expect(result.fallback).toBe(false);
    expect(result.media).toBe(localPlane.media);
    expect(result.prompt).toBe(localPlane.prompt);
  });
});
