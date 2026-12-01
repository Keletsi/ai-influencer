import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { publicUrl, registerGenerationRoutes, urlToDataUri, validateRequiredMedia } from "./generation.js";

const dirs = [];

function setup({ publicUrl: origin = "", jobs = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ohf-media-"));
  const app = { get() {}, post() {} };
  const store = path.join(dir, "jobs.json");
  if (jobs.length) fs.writeFileSync(store, JSON.stringify(jobs));
  registerGenerationRoutes(app, {
    UPLOAD_DIR: dir,
    GENERATED_DIR: path.join(dir, "generated"),
    PUBLIC_URL: origin,
    JOB_STORE: store,
  });
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* already gone */
    }
  }
});

describe("reference media resolution", () => {
  it("inlines a finished image picked from run history", () => {
    const dir = setup();
    const requestId = crypto.randomUUID();
    const bytes = Buffer.from("generated-png-bytes");
    fs.writeFileSync(path.join(dir, "generated", `${requestId}-0.png`), bytes);

    const uri = urlToDataUri(`/api/generate/content/${requestId}/0`);

    expect(uri).toBe(`data:image/png;base64,${bytes.toString("base64")}`);
  });

  it("still inlines a normal upload path", () => {
    const dir = setup();
    const bytes = Buffer.from("uploaded-jpeg-bytes");
    fs.writeFileSync(path.join(dir, "upload-1.jpg"), bytes);

    expect(urlToDataUri("/api/uploads/file/upload-1.jpg")).toBe(
      `data:image/jpeg;base64,${bytes.toString("base64")}`,
    );
  });

  it("passes absolute and data URLs through untouched", () => {
    setup();
    expect(urlToDataUri("https://example.com/person.png")).toBe("https://example.com/person.png");
    expect(urlToDataUri("data:image/png;base64,abc")).toBe("data:image/png;base64,abc");
  });

  it("fails clearly when a generated reference has been deleted", () => {
    setup();
    expect(() => urlToDataUri(`/api/generate/content/${crypto.randomUUID()}/0`)).toThrow(
      /no longer on this server/,
    );
  });
});

describe("public media resolution", () => {
  it("reuses OpenRouter's signed URL for a freshly generated clip", () => {
    const requestId = crypto.randomUUID();
    setup({
      jobs: [
        {
          requestId,
          status: "completed",
          providerUrls: ["https://storage.openrouter.ai/clip.mp4?token=abc"],
          providerUrlsExpireAt: Math.floor(Date.now() / 1000) + 3600,
        },
      ],
    });

    expect(publicUrl(`/api/generate/content/${requestId}/0`)).toBe(
      "https://storage.openrouter.ai/clip.mp4?token=abc",
    );
  });

  it("does not reuse an expired signed URL", () => {
    const requestId = crypto.randomUUID();
    setup({
      jobs: [
        {
          requestId,
          status: "completed",
          providerUrls: ["https://storage.openrouter.ai/clip.mp4?token=old"],
          providerUrlsExpireAt: 1,
        },
      ],
    });

    expect(publicUrl(`/api/generate/content/${requestId}/0`)).toBeNull();
  });

  it("turns an uploaded clip into an absolute URL only when PUBLIC_URL is set", () => {
    setup({ publicUrl: "https://app.example.com" });
    expect(publicUrl("/api/uploads/file/clip.mp4")).toBe(
      "https://app.example.com/api/uploads/file/clip.mp4",
    );

    setup();
    expect(publicUrl("/api/uploads/file/clip.mp4")).toBeNull();
  });

  it("lets a clip editor reuse a generated clip while its signed URL is live", () => {
    const requestId = crypto.randomUUID();
    setup({
      jobs: [
        {
          requestId,
          status: "completed",
          providerUrls: ["https://storage.openrouter.ai/clip.mp4?token=live"],
          providerUrlsExpireAt: Math.floor(Date.now() / 1000) + 3600,
        },
      ],
    });

    expect(() =>
      validateRequiredMedia(
        { providerModel: "black-forest-labs/flux-video-edit" },
        { video: [{ url: `/api/generate/content/${requestId}/0` }] },
      ),
    ).not.toThrow();
  });
});
