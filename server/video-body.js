/**
 * Pure builders for the OpenRouter video request.
 *
 * Kept out of the runner so the attachment roles can be tested without a
 * network call: a start image must become `frame_images[].first_frame`, an end
 * image `last_frame`, and everything else `input_references`. When a run
 * ignores its references, this is the first place to check.
 */

/** Turn the attached media into an explicit instruction the model cannot read
 *  as background prose. A reference image on its own is a hint; naming the
 *  role and what must stay identical is what makes it a constraint. */
export function withAttachmentBinding(prompt, media) {
  const has = (role) => Array.isArray(media?.[role]) && media[role].length > 0;
  const rules = [];
  if (has("start")) {
    rules.push(
      "The attached first-frame image is the exact opening shot: keep its location, people, hairstyles, skin tones, clothing and lighting.",
    );
  }
  if (has("end")) {
    rules.push("End on the attached last-frame image, matching it exactly.");
  }
  if (has("reference")) {
    rules.push(
      "The attached reference images define the exact subjects: the same people (faces, hair, skin tone, clothing) and the same robot/mascot (shape, colours and logo). Reuse them unchanged and do not invent different people or a different robot.",
    );
  }
  if (has("video")) {
    rules.push("The attached clip defines the motion and camera language to follow.");
  }
  if (has("audio")) {
    rules.push("The attached audio is the soundtrack; sync the action to it.");
  }
  if (rules.length === 0) return prompt;
  return `${rules.join(" ")}\n\n${prompt}`;
}

/** Role → file names, for the job log. No bytes, no data URIs, no secrets —
 *  just enough to answer "was the mascot actually attached?" after the fact. */
export function summarizeMedia(media) {
  const out = {};
  for (const [role, list] of Object.entries(media ?? {})) {
    if (!Array.isArray(list)) continue;
    const names = list
      .map((item) => (typeof item?.url === "string" ? item.url : ""))
      .filter(Boolean)
      .map((url) => {
        const path = url.split("?")[0];
        const base = path.slice(path.lastIndexOf("/") + 1);
        try {
          return decodeURIComponent(base).slice(0, 120);
        } catch {
          return base.slice(0, 120);
        }
      });
    if (names.length) out[role] = names;
  }
  return out;
}

/** Build the POST /videos body. `resolveImage` converts a same-origin upload
 *  path to a data URI (the provider cannot reach this server); `resolvePublic`
 *  maps a clip/audio path to a public HTTPS URL and may throw. */
export function buildVideoRequest(
  { model, prompt, media, settings },
  resolveImage = (url) => url,
  resolvePublic = (url) => url,
) {
  const urlsOf = (role) =>
    (Array.isArray(media?.[role]) ? media[role] : [])
      .map((item) => (typeof item?.url === "string" ? item.url : ""))
      .filter(Boolean);

  const start = urlsOf("start");
  const end = urlsOf("end");
  const reference = urlsOf("reference");
  const videos = urlsOf("video");
  const audios = urlsOf("audio");

  /* First and last frames are a different concept from references upstream:
     frames lock the opening and closing pixels, references only guide. */
  const frames = [];
  if (start[0]) {
    frames.push({
      type: "image_url",
      image_url: { url: resolveImage(start[0]) },
      frame_type: "first_frame",
    });
  }
  if (end[0]) {
    frames.push({
      type: "image_url",
      image_url: { url: resolveImage(end[0]) },
      frame_type: "last_frame",
    });
  }

  const refs = [];
  for (const url of reference) {
    refs.push({ type: "image_url", image_url: { url: resolveImage(url) } });
  }
  for (const url of videos) {
    refs.push({ type: "video_url", video_url: { url: resolvePublic(url) } });
  }
  for (const url of audios) {
    refs.push({ type: "audio_url", audio_url: { url: resolvePublic(url) } });
  }

  const body = { model: model.providerModel, prompt: withAttachmentBinding(prompt, media) };
  if (frames.length) body.frame_images = frames;
  if (refs.length) body.input_references = refs;
  /* Clip editors derive geometry from the source; sending aspect_ratio is a
     hard 400 on FLUX Video Edit/Upscale. */
  const preservesSource = /flux-video-(?:edit|upscale)/i.test(model.providerModel || model.id || "");
  if (typeof settings?.duration === "number" && !preservesSource) body.duration = settings.duration;
  if (settings?.resolution && !preservesSource) body.resolution = settings.resolution;
  if (settings?.aspectRatio && !preservesSource) body.aspect_ratio = settings.aspectRatio;
  if (typeof settings?.generateAudio === "boolean") body.generate_audio = settings.generateAudio;
  if (typeof settings?.seed === "number") body.seed = settings.seed;
  if (typeof settings?.upscaleFactor === "number") body.upscale_factor = settings.upscaleFactor;
  if (typeof settings?.creativity === "boolean") body.creativity = settings.creativity ? 1 : 0;
  return body;
}
