import { describe, expect, it } from "vitest";

import { buildVideoRequest, summarizeMedia, withAttachmentBinding } from "./video-body.js";

const model = { providerModel: "bytedance/seedance-2.0-mini" };

function media(roles) {
  const out = {};
  for (const [role, urls] of Object.entries(roles)) {
    out[role] = urls.map((url) => ({ id: url, url, role }));
  }
  return out;
}

describe("buildVideoRequest", () => {
  it("sends a start image as first_frame and an end image as last_frame", () => {
    const body = buildVideoRequest(
      {
        model,
        prompt: "a salon",
        media: media({
          start: ["/api/uploads/file/salon.jpg"],
          end: ["/api/uploads/file/robot.png"],
        }),
        settings: { duration: 15, resolution: "720p", aspectRatio: "16:9" },
      },
      (url) => `data:image/jpeg;base64,${url.split("/").pop()}`,
    );

    expect(body.model).toBe("bytedance/seedance-2.0-mini");
    expect(body.duration).toBe(15);
    expect(body.resolution).toBe("720p");
    expect(body.aspect_ratio).toBe("16:9");
    expect(body.frame_images).toEqual([
      {
        type: "image_url",
        image_url: { url: "data:image/jpeg;base64,salon.jpg" },
        frame_type: "first_frame",
      },
      {
        type: "image_url",
        image_url: { url: "data:image/jpeg;base64,robot.png" },
        frame_type: "last_frame",
      },
    ]);
    expect(body.input_references).toBeUndefined();
  });

  it("sends reference images through input_references and binds them in the prompt", () => {
    const body = buildVideoRequest(
      {
        model,
        prompt: "wifi magic in a salon",
        media: media({
          reference: ["/api/uploads/file/salon.jpg", "/api/uploads/file/robot.png"],
        }),
        settings: {},
      },
      (url) => `data:image/jpeg;base64,${url.split("/").pop()}`,
    );

    expect(body.input_references).toEqual([
      { type: "image_url", image_url: { url: "data:image/jpeg;base64,salon.jpg" } },
      { type: "image_url", image_url: { url: "data:image/jpeg;base64,robot.png" } },
    ]);
    expect(body.frame_images).toBeUndefined();
    expect(body.prompt).toMatch(/reference images define the exact subjects/i);
    expect(body.prompt).toMatch(/do not invent different people or a different robot/i);
    expect(body.prompt.endsWith("wifi magic in a salon")).toBe(true);
  });

  it("resolves clip and audio references through the public-URL resolver", () => {
    const seen = [];
    const body = buildVideoRequest(
      {
        model,
        prompt: "follow the clip",
        media: media({ video: ["/api/uploads/file/driver.mp4"], audio: ["/api/uploads/file/track.wav"] }),
        settings: {},
      },
      (url) => url,
      (url) => {
        seen.push(url);
        return `https://example.test${url}`;
      },
    );

    expect(seen).toEqual(["/api/uploads/file/driver.mp4", "/api/uploads/file/track.wav"]);
    expect(body.input_references).toEqual([
      { type: "video_url", video_url: { url: "https://example.test/api/uploads/file/driver.mp4" } },
      { type: "audio_url", audio_url: { url: "https://example.test/api/uploads/file/track.wav" } },
    ]);
  });

  it("leaves a text-only request alone", () => {
    const body = buildVideoRequest({ model, prompt: "just words", media: {}, settings: {} });
    expect(body).toEqual({ model: "bytedance/seedance-2.0-mini", prompt: "just words" });
  });

  it("does not send geometry or duration to FLUX clip editors", () => {
    const body = buildVideoRequest({
      model: { providerModel: "black-forest-labs/flux-video-edit" },
      prompt: "make it warmer",
      media: media({ video: ["https://example.com/clip.mp4"] }),
      settings: { aspectRatio: "16:9", duration: 5, resolution: "720p" },
    });

    expect(body.aspect_ratio).toBeUndefined();
    expect(body.duration).toBeUndefined();
    expect(body.resolution).toBeUndefined();
    expect(body.input_references).toEqual([
      { type: "video_url", video_url: { url: "https://example.com/clip.mp4" } },
    ]);
  });

  it("forwards FLUX upscale controls the way OpenRouter expects them", () => {
    const body = buildVideoRequest({
      model: { providerModel: "black-forest-labs/flux-video-upscale" },
      prompt: "",
      media: media({ video: ["https://example.com/clip.mp4"] }),
      settings: { upscaleFactor: 2, creativity: true },
    });

    expect(body.upscale_factor).toBe(2);
    expect(body.creativity).toBe(1);
    expect(body.aspect_ratio).toBeUndefined();
  });
});

describe("withAttachmentBinding", () => {
  it("returns the prompt unchanged when nothing is attached", () => {
    expect(withAttachmentBinding("hello", {})).toBe("hello");
  });

  it("names each attached role", () => {
    const text = withAttachmentBinding("scene", {
      start: [{ url: "a" }],
      end: [{ url: "b" }],
      audio: [{ url: "c" }],
    });
    expect(text).toMatch(/first-frame image is the exact opening shot/i);
    expect(text).toMatch(/End on the attached last-frame image/i);
    expect(text).toMatch(/attached audio is the soundtrack/i);
  });
});

describe("summarizeMedia", () => {
  it("keeps role and file name, never the full URL or bytes", () => {
    const summary = summarizeMedia(
      media({
        start: ["/api/uploads/file/1795703145876-ce29ec48-images.jpg"],
        reference: ["https://cdn.example.test/a/b/KONECTA%20Robot.png?token=secret"],
      }),
    );

    expect(summary).toEqual({
      start: ["1795703145876-ce29ec48-images.jpg"],
      reference: ["KONECTA Robot.png"],
    });
    expect(JSON.stringify(summary)).not.toContain("token");
  });
});
