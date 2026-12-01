import { useEffect, useRef, useState } from "react";
import {
  Captions,
  CircleAlert,
  Download,
  FileVideo,
  Info,
  LoaderCircle,
  Mic,
  Music2,
  RotateCcw,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Upload,
  WandSparkles,
  Zap,
} from "lucide-react";
import { toast } from "sonner";

import { AppFooter } from "@/components/layout/AppFooter";
import { AppHeader } from "@/components/layout/AppHeader";
import { ByokSettingsDialog } from "@/components/studio/ByokSettingsDialog";
import { Button } from "@/components/ui/button";
import { getProviderHealth } from "@/generation/actions";
import { uploadMedia } from "@/generation/upload";
import { extractVideoFrames, readVideoDuration } from "@/services/local-storage";
import { saveFile } from "@/studio/download";
import { analyzeScenes, planSound, renderSound, synthesizeVoice } from "@/sound/api";
import { PreviewPlayer } from "@/sound/PreviewPlayer";
import { SceneCard } from "@/sound/SceneCard";
import { StageRail } from "@/sound/StageRail";
import { Timeline } from "@/sound/Timeline";
import { EMPTY_SOUND_PROJECT, useSound } from "@/sound/store";
import type { Scene, SoundStage } from "@/sound/types";
import "@/sound/sound.css";

const VOICES = [
  { id: "en-ZA-LukeNeural", label: "Luke · South African English" },
  { id: "en-GB-RyanNeural", label: "Ryan · British English" },
  { id: "en-US-AndrewNeural", label: "Andrew · US English" },
];

const MOODS = [
  "confident corporate",
  "warm and minimal",
  "bright and upbeat",
  "cinematic and calm",
  "driving and modern",
];

const BUSY: SoundStage[] = ["uploading", "analyzing", "planning", "voicing", "scoring", "mixing"];

interface ProviderHealth {
  openrouter?: { configured?: boolean; source?: string };
}

function fmt(seconds: number): string {
  if (!Number.isFinite(seconds)) return "0:00";
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "sound-studio"
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function SoundStudio() {
  const inputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [dragging, setDragging] = useState(false);
  const [localUrl, setLocalUrl] = useState("");
  const [currentTime, setCurrentTime] = useState(0);
  const [keysOpen, setKeysOpen] = useState(false);
  const [showFinal, setShowFinal] = useState(false);
  const [health, setHealth] = useState<ProviderHealth | null>(null);
  const [title, setTitle] = useState("");

  const project = useSound((state) => state.project);
  const setProject = useSound((state) => state.setProject);
  const patch = useSound((state) => state.patch);
  const setStatus = useSound((state) => state.setStatus);
  const setScenes = useSound((state) => state.setScenes);
  const setBeats = useSound((state) => state.setBeats);
  const updateScene = useSound((state) => state.updateScene);
  const updateBeat = useSound((state) => state.updateBeat);
  const reset = useSound((state) => state.reset);

  const refreshHealth = () => {
    void getProviderHealth()
      .then((data) => setHealth(data as ProviderHealth))
      .catch(() => setHealth(null));
  };

  useEffect(() => {
    refreshHealth();
    return () => {
      if (localUrl) URL.revokeObjectURL(localUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const providerReady = Boolean(health?.openrouter?.configured);
  const providerLabel = providerReady ? "OpenRouter" : "Add key";
  const busy = Boolean(project && BUSY.includes(project.status));

  async function handleFile(file: File) {
    if (!file.type.startsWith("video/")) {
      toast.error("Please choose a video file.");
      return;
    }
    if (file.size > 80 * 1024 * 1024) {
      toast.error("That video is over the 80 MB upload limit.");
      return;
    }

    if (localUrl) URL.revokeObjectURL(localUrl);
    const objectUrl = URL.createObjectURL(file);
    setLocalUrl(objectUrl);
    setCurrentTime(0);
    setTitle("");
    setShowFinal(false);

    const id = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
    setProject({
      ...EMPTY_SOUND_PROJECT,
      id,
      name: file.name,
      createdAt: Date.now(),
      status: "uploading",
      goal: project?.goal ?? "",
      voice: project?.voice ?? "en-ZA-LukeNeural",
    });

    try {
      const [{ url }, duration, frames] = await Promise.all([
        uploadMedia(file),
        readVideoDuration(file),
        extractVideoFrames(file, 8, 512),
      ]);
      patch({ videoUrl: url, duration });

      setStatus("analyzing");
      const analyzed = await analyzeScenes(frames, duration);
      const scenes: Scene[] = analyzed.scenes.map((scene, i) => ({
        ...scene,
        thumbnail: frames[Math.min(i, Math.max(0, frames.length - 1))],
      }));
      setScenes(scenes, Boolean(analyzed.fallback));
      if (analyzed.message) {
        toast.message("Vision note", { description: analyzed.message });
      }

      setStatus("planning");
      const planned = await planSound({
        scenes: scenes.map(({ thumbnail: _thumbnail, ...rest }) => rest),
        duration,
        goal: project?.goal || "A polished short promotional video.",
        voice: project?.voice || "en-ZA-LukeNeural",
      });
      setBeats(planned.beats, planned.model);
      if (planned.title) setTitle(planned.title);
      if (planned.message) toast.message("Plan note", { description: planned.message });
      setStatus("ready");
      toast.success("Plan ready", {
        description: `${scenes.length} scenes · ${planned.beats.length} timed beats`,
      });
    } catch (error) {
      const message = errorMessage(error);
      setStatus("error", message);
      toast.error("Could not build the plan", { description: message });
    }
  }

  async function replan() {
    if (!project || !project.scenes.length) return;
    try {
      setStatus("planning");
      const planned = await planSound({
        scenes: project.scenes.map(({ thumbnail: _thumbnail, ...rest }) => rest),
        duration: project.duration,
        goal: project.goal,
        voice: project.voice,
      });
      setBeats(planned.beats, planned.model);
      if (planned.title) setTitle(planned.title);
      if (planned.message) toast.message("Plan note", { description: planned.message });
      setStatus("ready");
      toast.success("Beat sheet refreshed");
    } catch (error) {
      const message = errorMessage(error);
      setStatus("error", message);
      toast.error("Could not refresh the plan", { description: message });
    }
  }

  async function generateAudio() {
    if (!project) return;
    try {
      setStatus("voicing");
      await synthesizeVoice(
        project.beats.map((beat, i) => ({
          id: `beat-${i + 1}`,
          text: beat.voText,
          voice: project.voice,
        })),
      );

      setStatus("scoring");
      setStatus("mixing");
      const result = await renderSound({
        videoUrl: project.videoUrl,
        duration: project.duration,
        scenes: project.scenes,
        beats: project.beats,
        voice: project.voice,
        musicMood: project.beats[0]?.musicMood || "confident corporate",
      });
      patch({ outputUrl: result.url });
      setShowFinal(true);
      setCurrentTime(0);
      setStatus("done");
      toast.success("Sound Studio render complete", {
        description: "Your narrated, captioned video is ready to download.",
      });
    } catch (error) {
      const message = errorMessage(error);
      setStatus("error", message);
      toast.error("Render failed", { description: message });
    }
  }

  function seek(time: number) {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = time;
    setCurrentTime(time);
    void video.play().catch(() => undefined);
  }

  function handleReset() {
    reset();
    if (localUrl) URL.revokeObjectURL(localUrl);
    setLocalUrl("");
    setCurrentTime(0);
    setTitle("");
    setShowFinal(false);
    if (inputRef.current) inputRef.current.value = "";
  }

  async function download() {
    if (!project?.outputUrl) return;
    const ok = await saveFile(project.outputUrl, `sound-studio-${slugify(project.name || title || "video")}.mp4`);
    if (!ok) toast.error("Download failed. Try opening the file in a new tab.");
  }

  const activeBeat = project?.beats.find((beat) => currentTime >= beat.start && currentTime < beat.end);
  const activeScene = project?.scenes.find((scene) => currentTime >= scene.start && currentTime < scene.end);
  const activeCaption = activeBeat?.caption || activeScene?.caption || "";
  const previewSrc = showFinal && project?.outputUrl ? project.outputUrl : localUrl || project?.videoUrl || "";

  return (
    <div className="ss min-h-screen bg-background">
      <AppHeader
        active="sound"
        provider={providerLabel}
        providerReady={providerReady}
        busy={busy}
        onOpenProviders={() => setKeysOpen(true)}
      />
      <ByokSettingsDialog
        open={keysOpen}
        onOpenChange={setKeysOpen}
        onKeyChanged={refreshHealth}
        serverKeyConfigured={health?.openrouter?.source === "server"}
      />

      <main className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        <section className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
          <div>
            <span className="ss-eyebrow flex items-center gap-2">
              <AudioMark /> Sound Studio
            </span>
            <h1 className="mt-2 text-3xl font-bold tracking-tight sm:text-4xl">
              Give silent footage a professional voice.
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
              Drop a voiceless video. We detect the scenes with vision, write a timed
              caption and voice-over plan, then render narration and a score using
              free local audio — no paid voice models.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <span className="ss-chip"><Sparkles className="h-3 w-3" /> Free Nemotron planner</span>
            <span className="ss-chip"><Mic className="h-3 w-3" /> edge-tts voice</span>
            <span className="ss-chip"><Music2 className="h-3 w-3" /> Local score</span>
          </div>
        </section>

        {!project ? (
          <section className="ss-panel mt-8 p-4 sm:p-6">
            <input
              ref={inputRef}
              type="file"
              accept="video/*"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void handleFile(file);
              }}
            />
            <div
              className="ss-drop"
              data-dragging={dragging}
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                const file = event.dataTransfer.files?.[0];
                if (file) void handleFile(file);
              }}
            >
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-secondary text-primary">
                <Upload className="h-6 w-6" />
              </span>
              <div>
                <h2 className="text-lg font-semibold">Drop a silent video to begin</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  MP4, MOV or WebM · up to 80 MB · stays on this server
                </p>
              </div>
              <Button onClick={() => inputRef.current?.click()}>
                <FileVideo className="h-4 w-4" /> Choose video
              </Button>
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <ShieldCheck className="h-3.5 w-3.5" /> Your OpenRouter key is read from this browser session only.
              </p>
            </div>

            <div className="mt-6 grid gap-3 md:grid-cols-3">
              {[
                { icon: ScanLine, title: "1 · See the scenes", body: "Frames are sampled and a free vision model finds shots, on-screen text and clickable markers." },
                { icon: Captions, title: "2 · Plan the edit", body: "Nemotron writes a timed beat sheet: captions, narration and music mood for each scene." },
                { icon: WandSparkles, title: "3 · Render free audio", body: "edge-tts narration and a local score are mixed and burned in, then exported as MP4." },
              ].map((item) => (
                <div key={item.title} className="rounded-xl border border-border bg-card p-4">
                  <item.icon className="h-4 w-4 text-primary" />
                  <p className="mt-2 text-sm font-semibold">{item.title}</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{item.body}</p>
                </div>
              ))}
            </div>
          </section>
        ) : (
          <section className="mt-8 space-y-5">
            <div className="ss-panel p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    {title || "Sound Studio project"}
                  </p>
                  <p className="truncate text-sm font-semibold">{project.name}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {project.planModel ? <span className="ss-chip font-mono">{project.planModel}</span> : null}
                  {project.outputUrl ? (
                    <Button size="sm" onClick={() => void download()}>
                      <Download className="h-4 w-4" /> Download MP4
                    </Button>
                  ) : null}
                  <Button size="sm" variant="outline" onClick={handleReset}>
                    <RotateCcw className="h-4 w-4" /> New video
                  </Button>
                </div>
              </div>
              <div className="mt-5">
                <StageRail status={project.status} busy={busy} />
              </div>
              {project.error ? (
                <div className="mt-4 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
                  <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{project.error}</span>
                </div>
              ) : null}
              {project.visionFallback ? (
                <div className="mt-4 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>Vision was unavailable, so scenes were split evenly. You can still edit every caption and beat.</span>
                </div>
              ) : null}
            </div>

            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
              <div className="space-y-5">
                <div className="ss-panel p-4 sm:p-5">
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-sm font-semibold">Preview & timeline</h2>
                    <div className="flex items-center gap-2">
                      {project.outputUrl ? (
                        <div className="flex rounded-lg border border-border bg-muted/40 p-0.5">
                          <button
                            type="button"
                            className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                              !showFinal ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"
                            }`}
                            onClick={() => {
                              setShowFinal(false);
                              setCurrentTime(0);
                            }}
                          >
                            Original
                          </button>
                          <button
                            type="button"
                            className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                              showFinal ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"
                            }`}
                            onClick={() => {
                              setShowFinal(true);
                              setCurrentTime(0);
                            }}
                          >
                            Final · with sound
                          </button>
                        </div>
                      ) : null}
                      <span className="font-mono text-xs text-muted-foreground">
                        {fmt(currentTime)} / {fmt(project.duration)}
                      </span>
                    </div>
                  </div>
                  <div className="grid gap-4 md:grid-cols-[minmax(0,260px)_minmax(0,1fr)]">
                    <PreviewPlayer
                      videoUrl={previewSrc}
                      caption={showFinal ? undefined : activeCaption}
                      hotspot={showFinal ? undefined : activeScene?.hotspot}
                      videoRef={videoRef}
                      onTimeUpdate={setCurrentTime}
                      onLoadedMetadata={(duration) => {
                        if (!project.duration) patch({ duration });
                      }}
                    />
                    <div className="flex min-w-0 flex-col gap-3">
                      <Timeline
                        scenes={project.scenes}
                        beats={project.beats}
                        duration={project.duration}
                        currentTime={currentTime}
                        onSeek={seek}
                        live={busy}
                      />
                      <div className="rounded-xl border border-border bg-muted/40 p-3">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                          Active caption
                        </p>
                        <p className="mt-1 text-sm font-medium">{activeCaption || "—"}</p>
                        {activeBeat?.voText ? (
                          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                            VO: “{activeBeat.voText}”
                          </p>
                        ) : null}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button onClick={() => void generateAudio()} disabled={busy || !project.beats.length}>
                          {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <WandSparkles className="h-4 w-4" />}
                          {project.status === "done" ? "Re-render audio" : "Generate audio & export"}
                        </Button>
                        <Button variant="outline" size="default" onClick={() => seek(0)}>
                          <RotateCcw className="h-4 w-4" /> Replay
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="ss-panel p-4 sm:p-5">
                  <div className="mb-3 flex items-center justify-between">
                    <h2 className="text-sm font-semibold">Detected scenes</h2>
                    <span className="text-xs text-muted-foreground">{project.scenes.length} shots</span>
                  </div>
                  <div className="ss-scroll grid max-h-[680px] gap-3 overflow-y-auto pr-1 sm:grid-cols-2 xl:grid-cols-3">
                    {project.scenes.map((scene, i) => (
                      <SceneCard
                        key={scene.id}
                        scene={scene}
                        index={i}
                        active={activeScene?.id === scene.id}
                        onCaptionChange={(caption) => updateScene(scene.id, { caption })}
                        onSeek={seek}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <aside className="space-y-5">
                <div className="ss-panel space-y-4 p-4 sm:p-5">
                  <div>
                    <h2 className="text-sm font-semibold">Direction</h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">Tune the plan, then re-plan.</p>
                  </div>
                  <label className="block">
                    <span className="mb-1.5 block text-[11px] font-semibold text-muted-foreground">Campaign goal</span>
                    <textarea
                      className="ss-input min-h-24 resize-y"
                      value={project.goal}
                      placeholder="e.g. Promote our event registration platform to corporate planners"
                      onChange={(e) => patch({ goal: e.target.value })}
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-[11px] font-semibold text-muted-foreground">Voice</span>
                    <select
                      className="ss-input"
                      value={project.voice}
                      onChange={(e) => patch({ voice: e.target.value })}
                    >
                      {VOICES.map((voice) => (
                        <option key={voice.id} value={voice.id}>{voice.label}</option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1.5 block text-[11px] font-semibold text-muted-foreground">Music mood</span>
                    <select
                      className="ss-input"
                      value={project.beats[0]?.musicMood || MOODS[0]}
                      onChange={(e) => {
                        const mood = e.target.value;
                        project.beats.forEach((beat, i) => updateBeat(i, { musicMood: mood }));
                      }}
                    >
                      {MOODS.map((mood) => (
                        <option key={mood} value={mood}>{mood}</option>
                      ))}
                    </select>
                  </label>
                  <Button variant="outline" className="w-full" onClick={() => void replan()} disabled={busy}>
                    <Sparkles className="h-4 w-4" /> Re-plan with these settings
                  </Button>
                </div>

                <div className="ss-panel p-4 sm:p-5">
                  <div className="mb-3 flex items-center justify-between">
                    <h2 className="text-sm font-semibold">Beat sheet</h2>
                    <span className="text-xs text-muted-foreground">{project.beats.length} beats</span>
                  </div>
                  <div className="ss-scroll max-h-96 space-y-2 overflow-y-auto pr-1">
                    {project.beats.map((beat, i) => (
                      <div key={`${beat.sceneId}-${i}`} className="rounded-lg border border-border p-2.5">
                        <p className="mb-2 font-mono text-[10px] text-muted-foreground">
                          {beat.start.toFixed(1)}–{beat.end.toFixed(1)}s · {beat.sceneId}
                        </p>
                        <input
                          className="ss-input mb-2"
                          value={beat.caption}
                          maxLength={90}
                          aria-label={`Caption for beat ${i + 1}`}
                          onChange={(e) => updateBeat(i, { caption: e.target.value })}
                        />
                        <textarea
                          className="ss-input min-h-16 resize-y"
                          value={beat.voText}
                          maxLength={400}
                          aria-label={`Voice-over for beat ${i + 1}`}
                          onChange={(e) => updateBeat(i, { voText: e.target.value })}
                        />
                      </div>
                    ))}
                  </div>
                </div>

                <div className="ss-panel p-4 sm:p-5">
                  <h2 className="text-sm font-semibold">Why this stays free</h2>
                  <ul className="mt-3 space-y-2 text-xs leading-relaxed text-muted-foreground">
                    <li className="flex gap-2"><Zap className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" /> Planning uses free OpenRouter models.</li>
                    <li className="flex gap-2"><Mic className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" /> Narration uses edge-tts — no voice API bill.</li>
                    <li className="flex gap-2"><Music2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" /> Music and muxing are synthesized locally.</li>
                  </ul>
                </div>
              </aside>
            </div>
          </section>
        )}
      </main>

      <AppFooter />
    </div>
  );
}

function AudioMark() {
  return (
    <span className="flex h-5 w-5 items-center justify-center rounded-md bg-primary text-primary-foreground">
      <Music2 className="h-3 w-3" />
    </span>
  );
}
