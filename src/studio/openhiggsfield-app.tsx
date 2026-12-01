"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import "./studio.css";

import { AppHeader } from "@/components/layout/AppHeader";
import { getGenerationStatuses, getProviderHealth, getServerRuns, recoverGeneration, submitGeneration } from "@/generation/actions";
import { MissingCredentialsError, hasAnyCredentials } from "@/generation/credentials";
import { MODELS, DEFAULT_MODEL, getModel } from "@/generation/catalog";
import type { Surface } from "@/generation/catalog";
import { assemblePlane } from "@/generation/plane";
import type { GenerationStatus } from "@/generation/platform";
import type { ProviderHealth } from "./providers-modal";
import { toHealth } from "./providers-modal";
import { POLL_DEADLINE_MS, stopWatching, watchRequest } from "@/generation/poll";
import { useActive } from "@/generation/stores/active";
import { useImagePrompt, useVideoPrompt } from "@/generation/stores/prompt";
import { useSettings } from "@/generation/stores/settings";

import { GRAIN_URI, artFor } from "./artwork";
import { Composer } from "./composer";
import { fileNameFor, saveFile } from "./download";
import { ProvidersModal } from "./providers-modal";
import {
  CROSS_VIEWS,
  countSetting,
  durationBadge,
  metaOf,
  ratioToCss,
  type GalleryView,
} from "./data";
import { Gallery } from "./gallery";
import { loadHistory, loadDismissedRuns, mergeHistory, replaceRequest, requestIdOf, saveDismissedRuns, saveHistory, stepRun, type RunRecord } from "./history";
import { CloseIcon, UndoIcon } from "./icons";
import { SelectionBar, type SaveProgress } from "./selection-bar";
import { Topbar } from "./topbar";
import { Viewer } from "./viewer";

/* Long enough to read the bar and reach it; the drain line states the window. */
const UNDO_MS = 6000;

export interface ActiveRun {
  /** Identifies the skeleton this run occupies, so a batch clears one tile at
      a time as its own request settles. */
  id: string;
  surface: Surface;
  modelLabel: string;
  ratio: string;
  startedAt: number;
}

type RunDraft = {
  surface: Surface;
  modelId: string;
  modelLabel: string;
  prompt: string;
  ratio: string;
  meta: string;
  badge?: string;
  settings?: Record<string, unknown>;
  createdAt: number;
};

function hueOf(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) % 360;
  return h;
}

function rowId(requestId: string, offset: number, count: number): string {
  return count > 1 ? `${requestId}#${offset}` : requestId;
}

function draftOf(record: RunRecord): RunDraft {
  return {
    surface: record.surface,
    modelId: record.modelId,
    modelLabel: record.modelLabel,
    prompt: record.prompt,
    ratio: record.ratio,
    meta: record.meta,
    badge: record.badge,
    settings: record.settings,
    createdAt: record.createdAt,
  };
}

function runningRows(requestId: string, count: number, draft: RunDraft): RunRecord[] {
  return Array.from({ length: count }, (_, offset) => {
    const id = rowId(requestId, offset, count);
    return {
      id,
      requestId,
      surface: draft.surface,
      modelId: draft.modelId,
      modelLabel: draft.modelLabel,
      prompt: draft.prompt,
      ratio: draft.ratio,
      meta: draft.meta,
      badge: draft.badge,
      kind: draft.surface,
      urls: [],
      status: "running",
      art: artFor(draft.surface, hueOf(id), id),
      createdAt: draft.createdAt,
      settings: draft.settings,
    };
  });
}

function terminalRows(requestId: string, draft: RunDraft, status: GenerationStatus): RunRecord[] {
  const urls = status.video
    ? [status.video.url]
    : (status.images ?? []).map((image) => image.url);
  const completed = status.status === "completed" && urls.length > 0;
  const base = status.requestId || requestId;
  const failure = completed ? undefined : failureText(status);
  const delivered: Array<string | null> = completed ? urls : [null];
  const perRowCost =
    completed && typeof status.costUsd === "number" ? status.costUsd / delivered.length : undefined;
  return delivered.map((url, offset) => {
    const id = rowId(base, offset, delivered.length);
    return {
      id,
      requestId: base,
      providerJobId: status.providerJobId,
      costUsd: perRowCost,
      surface: draft.surface,
      modelId: draft.modelId,
      modelLabel: draft.modelLabel,
      prompt: draft.prompt,
      ratio: draft.ratio,
      meta: draft.meta,
      badge: draft.badge,
      kind: draft.surface,
      urls: url ? [url] : [],
      status: completed ? "completed" : "failed",
      error: failure,
      art: artFor(draft.surface, hueOf(id), id),
      createdAt: draft.createdAt,
      settings: draft.settings,
    };
  });
}

function failedRows(requestId: string, count: number, draft: RunDraft, error: string): RunRecord[] {
  return runningRows(requestId, count, draft).map((row) => ({
    ...row,
    status: "failed" as const,
    error,
  }));
}

function failureText(status: GenerationStatus): string {
  if (status.status === "nsfw") return "the platform flagged the result as NSFW";
  if (status.status === "canceled") return "the run was canceled";
  if (typeof status.error === "string" && status.error) return status.error;
  return "the platform reported a failure";
}

/** Provider messages that are already a complete instruction should not be
    wrapped in advice about the prompt — the fix is the key or the balance. */
function isCredentialProblem(text: string): boolean {
  return /insufficient credits|rejected the key|api key|credential|paste a fresh key/i.test(text);
}

function describeError(caught: unknown): string {
  const message = caught instanceof Error ? caught.message : String(caught);
  if (caught instanceof MissingCredentialsError || message.includes("Missing provider")) {
    return "Add your provider credentials in the Providers menu to generate.";
  }
  if (isCredentialProblem(message)) return message;
  return `Generation failed — ${message}. Try again; if it repeats, check your credentials.`;
}

export function OpenHiggsfieldApp({ fontClassName = "" }: { fontClassName?: string }) {
  const surface = useActive((state) => state.surface);
  const modelId = useActive((state) => state.model);
  const setModel = useActive((state) => state.setModel);
  const model = getModel(modelId);
  const setSettings = useSettings((state) => state.set);

  const [history, setHistory] = useState<RunRecord[]>([]);
  const [runs, setRuns] = useState<ActiveRun[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [freshIds, setFreshIds] = useState<string[]>([]);
  const [viewerId, setViewerId] = useState<string | null>(null);
  const [view, setView] = useState<GalleryView>(surface);
  const [focusNonce, setFocusNonce] = useState(0);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  /* Deleting drops the only copy of a run — the platform's result URLs are not
     re-derivable — so the records are held aside until the bar times out. */
  const [deleted, setDeleted] = useState<RunRecord[] | null>(null);
  /* Picked runs, in the order they were picked: the count stack shows the most
     recent sheets on top, and a range extends from the last one touched. */
  const [selected, setSelected] = useState<string[]>([]);
  const [saving, setSaving] = useState<SaveProgress | null>(null);
  const [health, setHealth] = useState<ProviderHealth | null>(null);
  const [keysOpen, setKeysOpen] = useState(false);

  const galleryRef = useRef<HTMLDivElement>(null);
  const rangeAnchor = useRef<number | null>(null);
  const visibleRef = useRef<RunRecord[]>([]);
  /* Presses number their own skeletons, so two batches in flight together can
     never claim the same tile. */
  const press = useRef(0);
  const alive = useRef(true);
  const freshTimers = useRef<number[]>([]);
  const historyRef = useRef(history);
  historyRef.current = history;
  const dismissedRef = useRef<Set<string>>(loadDismissedRuns());

  /* The model picker can cross surfaces, so the scope follows it — unless the
     visitor parked on a scope that spans both. */
  useEffect(() => {
    setView((current) => (CROSS_VIEWS.has(current) ? current : surface));
  }, [surface]);

  /* Read once on mount. A load that finishes after unmount must not mark the
     next mount hydrated, or the empty initial list is written over the store. */
  useEffect(() => {
    let live = true;
    void loadHistory()
      .then((rows) => {
        if (!live) return;
        setHistory((current) => mergeHistory(rows, current));
        setHistoryLoaded(true);
      })
      .catch(() => {
        if (live) setHistoryLoaded(true);
      });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (historyLoaded) void saveHistory(history);
  }, [historyLoaded, history]);

  useEffect(() => {
    let live = true;
    void getProviderHealth()
      .then((data) => {
        if (!live) return;
        const next = toHealth(data);
        setHealth(next);
        /* OpenRouter is the primary route. The model persists across visits,
           so only repair a stale id rather than switching providers based on
           whichever key happens to be present. */
        try {
          getModel(useActive.getState().model);
        } catch {
          useActive.getState().setModel(DEFAULT_MODEL);
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  /* Reload the health card when providers change — the modal saves to
     localStorage, so the lamp reflects it without a page refresh. */
  const refreshHealth = useCallback(() => {
    void getProviderHealth()
      .then((data) => setHealth(toHealth(data)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      stopWatching();
      for (const timer of freshTimers.current) clearTimeout(timer);
    };
  }, []);

  /* Each arrival blooms on its own clock: a batch lands over several seconds,
     and one shared timer would cut the last tile's entrance short. */
  const markFresh = useCallback((ids: string[]) => {
    setFreshIds((prev) => [...prev, ...ids]);
    freshTimers.current.push(
      window.setTimeout(
        () => setFreshIds((prev) => prev.filter((id) => !ids.includes(id))),
        900,
      ),
    );
  }, []);

  /* One watch per platform request, used both by Generate and by a reload that
     found running rows already in the log. */
  const resume = useCallback(
    async (requestId: string, draft: RunDraft, expected: number) => {
      try {
        const status = await watchRequest(requestId, {
          deadline: draft.createdAt + POLL_DEADLINE_MS,
        });
        if (!alive.current) return;
        const records = terminalRows(requestId, draft, status);
        setHistory((prev) => {
          const next = replaceRequest(prev, requestId, records);
          void saveHistory(next);
          return next;
        });
        markFresh(records.filter((record) => record.status === "completed").map((record) => record.id));
        if (records.some((record) => record.status === "failed")) {
          const failure = records[0]?.error ?? "the provider reported a failure";
          if (isCredentialProblem(failure)) setKeysOpen(true);
          setError(
            (prev) =>
              prev ??
              (isCredentialProblem(failure)
                ? `Run not delivered — ${failure}`
                : `Run not delivered — ${failure.replace(/[.!?]+$/, "")}. Adjust the prompt or settings and retry.`),
          );
        }
      } catch (caught) {
        if (!alive.current) return;
        const message = describeError(caught);
        if (message.includes("provider credentials")) setKeysOpen(true);
        setHistory((prev) => {
          const next = replaceRequest(prev, requestId, failedRows(requestId, expected, draft, message));
          void saveHistory(next);
          return next;
        });
        setError((prev) => prev ?? message);
      }
    },
    [markFresh],
  );

  /* After the log hydrates, pick up any request that was still on the platform
     when the last session died. Generate starts its own watch; this is the
     refresh path. */
  useEffect(() => {
    if (!historyLoaded) return;
    const groups = new Map<string, RunRecord[]>();
    for (const record of historyRef.current) {
      if (record.status !== "running" || !record.requestId) continue;
      const rows = groups.get(record.requestId) ?? [];
      rows.push(record);
      groups.set(record.requestId, rows);
    }
    for (const [requestId, rows] of groups) {
      void resume(requestId, draftOf(rows[0]!), rows.length);
    }
  }, [historyLoaded, resume]);

  /* The server keeps every job, including ones this browser never saw — a
     cleared profile, another tab, or a delivery that failed after the render.
     Completed runs whose file is on disk come back into the gallery, so a
     paid-for video is never stranded in the log. */
  useEffect(() => {
    if (!historyLoaded) return;
    let cancelled = false;
    void (async () => {
      let runs;
      try {
        runs = await getServerRuns(80, true);
      } catch {
        return; // the server log is a bonus, never a requirement
      }
      if (cancelled) return;
      const known = new Set(historyRef.current.map((record) => requestIdOf(record)));
      const restored: RunRecord[] = [];
      for (const run of runs) {
        if (run.status !== "completed" || run.urls.length === 0) continue;
        if (known.has(run.requestId) || dismissedRef.current.has(run.requestId)) continue;
        const entry = MODELS.find(
          (model) => model.id === run.model || model.providerModel === run.providerModel,
        );
        const surface: Surface = run.kind === "image" ? "image" : (entry?.surface ?? "video");
        const label = entry?.label ?? run.providerModel?.split("/").pop() ?? "OpenRouter run";
        const attached = run.attachments
          ? Object.values(run.attachments).reduce((total, list) => total + list.length, 0)
          : 0;
        restored.push({
          id: run.requestId,
          requestId: run.requestId,
          providerJobId: run.providerJobId,
          costUsd: run.costUsd,
          surface,
          modelId: entry?.id ?? run.model ?? "",
          modelLabel: label,
          prompt: run.prompt ?? "Recovered from OpenRouter",
          ratio: surface === "image" ? "1 / 1" : "16 / 9",
          meta: attached
            ? `Restored · ${attached} input${attached === 1 ? "" : "s"}`
            : "Recovered · server log",
          kind: surface,
          urls: run.urls,
          status: "completed",
          art: artFor(surface, hueOf(run.requestId), run.requestId),
          createdAt: run.finishedAt ?? run.createdAt ?? Date.now(),
        });
        known.add(run.requestId);
      }
      if (restored.length === 0) return;
      setHistory((prev) => {
        const next = mergeHistory(prev, restored);
        void saveHistory(next);
        return next;
      });
      markFresh(restored.map((record) => record.id));
    })();
    return () => {
      cancelled = true;
    };
  }, [historyLoaded, markFresh]);

  const visible = useMemo(() => {
    if (view === "assets") return history;
    if (view === "favorites") return history.filter((record) => record.favorite === true);
    return history.filter((record) => record.surface === view);
  }, [history, view]);

  const switchView = useCallback(
    (next: GalleryView) => {
      setView(next);
      galleryRef.current?.scrollTo({ top: 0 });
      if (CROSS_VIEWS.has(next) || next === surface) return;
      const first = MODELS.find((entry) => entry.surface === next);
      if (first) setModel(first.id);
    },
    [setModel, surface],
  );

  /* Presses do not wait on each other. A press snapshots its own plane, opens
     its own skeletons and keeps its own watch, so the composer is free the
     moment the tiles appear and any number of runs can be in flight. */
  const generate = useCallback(async () => {
    /* The key may live in this browser (BYOK) or the server's .env — the
       server falls back to it. Only block when neither is configured. */
    const serverReady = health?.openrouter.configured;
    if (!hasAnyCredentials() && !serverReady) {
      setKeysOpen(true);
      setError("Add your provider credentials to generate.");
      return;
    }
    const plane = assemblePlane();
    if (!plane.prompt.text.trim()) return;

    const entry = getModel(plane.model);
    /* An image-to-video job with nothing attached silently falls back to
       text-to-video upstream — the classic "why did it ignore my photo?"
       run. Stop it here instead of paying for it. */
    const attachedImage = ["start", "end", "reference"].some(
      (role) => (plane.media[role as "start" | "end" | "reference"]?.length ?? 0) > 0,
    );
    if (entry.surface === "video" && useActive.getState().mode === "image-to-video" && !attachedImage) {
      setError(
        "Image-to-video needs a start frame or a reference. Attach one in the composer, or switch the mode to Text-to-video.",
      );
      return;
    }
    /* Clip-only editors (FLUX Video Edit/Upscale, Aleph 2) cannot invent a
       source. Without this the provider rejects the paid request. */
    const clipOnly = entry.modes.length === 1 && entry.modes[0] === "video-to-video";
    if (clipOnly && (plane.media.video?.length ?? 0) === 0) {
      setError(`${entry.label} needs a source clip. Attach a video in the composer first.`);
      return;
    }
    /* Uploaded clips need PUBLIC_URL; generated clips can resolve through the
       signed provider URL the server kept for them. */
    const localClip = (plane.media.video ?? []).some(
      (item) => typeof item.url === "string" && item.url.startsWith("/api/uploads/"),
    );
    if (clipOnly && localClip && !health?.canHostVideo) {
      setError(
        `${entry.label} needs OpenRouter to fetch the clip from a public HTTPS URL. Set PUBLIC_URL to your deployed origin, or attach the clip by absolute https URL.`,
      );
      return;
    }
    const ratio = ratioToCss(
      plane.settings.aspectRatio,
      entry.surface === "image" ? "4 / 3" : "16 / 9",
    );
    const meta = metaOf(entry, plane.settings);
    const badge = entry.surface === "video" ? durationBadge(plane.settings) : undefined;

    /* Batch size resolves to results, not to requests. A model that carries its
       own count answers one request with that many media; every other model is
       submitted once per result. Either way the grid opens the same number of
       skeletons, and each request clears the ones it owns. */
    const native = countSetting(entry);
    const expected = native
      ? Math.max(1, Number(plane.settings[native.key]) || 1)
      : useActive.getState().batch;
    const startedAt = Date.now();
    const seq = ++press.current;
    const pending: ActiveRun[] = Array.from({ length: expected }, (_, index) => ({
      id: `pending-${seq}-${index}`,
      surface: entry.surface,
      modelLabel: entry.label,
      ratio,
      startedAt,
    }));
    const slots = native
      ? [{ skeletons: pending.map((slot) => slot.id) }]
      : pending.map((slot) => ({ skeletons: [slot.id] }));
    const draft: RunDraft = {
      surface: entry.surface,
      modelId: entry.id,
      modelLabel: entry.label,
      prompt: plane.prompt.text.trim(),
      ratio,
      meta,
      badge,
      settings: plane.settings,
      createdAt: startedAt,
    };

    setError(null);
    /* Newest press on top, above whatever is still rendering from the last. */
    setRuns((prev) => [...pending, ...prev]);
    galleryRef.current?.scrollTo({ top: 0, behavior: "smooth" });

    const runOne = async (slot: { skeletons: string[] }) => {
      try {
        const queued = await submitGeneration(plane);
        setHistory((prev) => {
          const next = [...runningRows(queued.requestId, slot.skeletons.length, draft), ...prev];
          void saveHistory(next);
          return next;
        });
        setRuns((prev) => prev.filter((active) => !slot.skeletons.includes(active.id)));
        await resume(queued.requestId, draft, slot.skeletons.length);
      } catch (caught) {
        if (!alive.current) return;
        const message = describeError(caught);
        if (message.includes("provider credentials")) setKeysOpen(true);
        setError((prev) => prev ?? message);
      } finally {
        if (alive.current) {
          setRuns((prev) => prev.filter((active) => !slot.skeletons.includes(active.id)));
        }
      }
    };

    await Promise.all(slots.map(runOne));
  }, [resume, health]);

  /* Reuse restores the whole plane the run was made from — model, its dials,
     then the words. A reuse that dropped the ratio and resolution would
     re-render a different picture from the same prompt. */
  const retry = useCallback(
    (record: RunRecord) => {
      if (MODELS.some((entry) => entry.id === record.modelId)) {
        setModel(record.modelId);
        if (record.settings) setSettings(record.modelId, record.settings);
      }
      (record.surface === "image" ? useImagePrompt : useVideoPrompt).getState().setText(record.prompt);
      setViewerId(null);
      setError(null);
      setFocusNonce((n) => n + 1);
    },
    [setModel, setSettings],
  );

  const toggleFavorite = useCallback((record: RunRecord) => {
    setHistory((prev) =>
      prev.map((entry) =>
        entry.id === record.id ? { ...entry, favorite: !entry.favorite } : entry,
      ),
    );
  }, []);

  const deleteRuns = useCallback((records: RunRecord[]) => {
    if (records.length === 0) return;
    const ids = new Set(records.map((record) => record.id));
    setHistory((prev) => prev.filter((entry) => !ids.has(entry.id)));
    /* A deletion is remembered against the request id, so a run restored
       from the server log cannot come back on the next load. */
    for (const record of records) dismissedRef.current.add(requestIdOf(record));
    saveDismissedRuns(dismissedRef.current);
    setDeleted(records);
  }, []);

  const deleteRun = useCallback((record: RunRecord) => deleteRuns([record]), [deleteRuns]);

  /* History is newest-first by construction, so the restored runs drop back
     into their own places rather than onto the top of the grid. */
  const restoreDeleted = useCallback(() => {
    if (!deleted) return;
    setHistory((prev) => {
      const here = new Set(prev.map((entry) => entry.id));
      const back = deleted.filter((entry) => !here.has(entry.id));
      if (back.length === 0) return prev;
      return [...prev, ...back].sort((a, b) => b.createdAt - a.createdAt);
    });
    setDeleted(null);
  }, [deleted]);

  useEffect(() => {
    if (!deleted) return;
    const timer = setTimeout(() => setDeleted(null), UNDO_MS);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDeleted(null);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [deleted]);

  /* ---------- picking runs ----------

     The grid is in selection mode whenever something is picked, so the mode has
     no switch of its own: the checkbox that appears on hover is the way in, and
     the toolbar's cross is the way out. */

  const pickedSet = useMemo(() => new Set(selected), [selected]);
  const byId = useMemo(() => new Map(history.map((record) => [record.id, record])), [history]);
  const pickedRecords = useMemo(
    () => selected.map((id) => byId.get(id)).filter((record) => record !== undefined),
    [selected, byId],
  );

  /* The range gesture walks the scope the visitor is looking at, and the walk
     happens inside the handler — reading it from a dependency would rebuild the
     callback on every history change and re-render all forty tiles with it. */
  useEffect(() => {
    visibleRef.current = visible;
  }, [visible]);

  /* A run that left the grid cannot stay picked — deleted, aged out of the cap,
     or released from the shelf while the Favorites scope was the one on screen.
     The toolbar counts what the visitor can still see it acting on. */
  const visibleIds = useMemo(() => new Set(visible.map((record) => record.id)), [visible]);
  useEffect(() => {
    setSelected((prev) => {
      const next = prev.filter((id) => visibleIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [visibleIds]);

  /* Switching scope switches what "everything picked" means, so the selection
     does not travel with it. */
  useEffect(() => {
    setSelected([]);
    rangeAnchor.current = null;
  }, [view]);

  const clearPicked = useCallback(() => {
    setSelected([]);
    rangeAnchor.current = null;
  }, []);

  const togglePick = useCallback((id: string, index: number, range: boolean) => {
    const from = rangeAnchor.current;
    rangeAnchor.current = index;
    setSelected((prev) => {
      if (range && from !== null) {
        const span = visibleRef.current
          .slice(Math.min(from, index), Math.max(from, index) + 1)
          .filter((record) => record.status !== "running")
          .map((record) => record.id);
        const held = new Set(prev);
        return [...prev, ...span.filter((entry) => !held.has(entry))];
      }
      return prev.includes(id) ? prev.filter((entry) => entry !== id) : [...prev, id];
    });
  }, []);

  /* Escape leaves the selection the way it leaves every other transient layer
     in the studio. The viewer owns the key while it is open. */
  useEffect(() => {
    if (selected.length === 0 || viewerId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") clearPicked();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [selected.length, viewerId, clearPicked]);

  /* One keep for the whole selection: if every picked run is already kept the
     press releases them, which is what a pressed control has to mean. */
  const favoritePicked = useCallback(() => {
    const ids = new Set(selected);
    const keep = !pickedRecords.every((record) => record.favorite === true);
    setHistory((prev) =>
      prev.map((entry) => (ids.has(entry.id) ? { ...entry, favorite: keep } : entry)),
    );
  }, [selected, pickedRecords]);

  const deletePicked = useCallback(() => {
    deleteRuns(pickedRecords);
    clearPicked();
  }, [deleteRuns, pickedRecords, clearPicked]);

  /* One run, saved from its card. The refusal is reported through the strip the
     composer already reserves for it — a 32px button on a picture has no room
     to explain itself, and the viewer's own Download states what to do next. */
  const downloadRun = useCallback(async (record: RunRecord) => {
    const url = record.urls[0];
    if (!url) return;
    const ok = await saveFile(url, fileNameFor(record, 0));
    if (!ok) {
      setError(
        "The platform’s CDN refused the read, so this run could not be saved. Open it to save it from the browser instead.",
      );
    }
  }, []);

  /* A failed delivery is not always a failed render. With a provider job id
     the server can re-read OpenRouter and pull the finished file down; the
     row then becomes a normal, downloadable result. */
  const recoverRun = useCallback(
    async (record: RunRecord) => {
      const requestId = record.requestId;
      if (!requestId) {
        setError("This run has no server id to recover.");
        return;
      }
      setError(null);
      try {
        const result = await recoverGeneration(requestId);
        if (!result.recovered) {
          setError(
            `OpenRouter still reports this run as “${result.state || "unknown"}” — there is no finished file to fetch yet.`,
          );
          return;
        }
        const files = result.job.video
          ? [result.job.video.url]
          : (result.job.images ?? []).map((image) => image.url);
        if (files.length === 0) {
          setError("OpenRouter reported a completed run but returned no file.");
          return;
        }
        const targets = historyRef.current.filter((entry) => entry.requestId === requestId);
        const recovered = targets
          .filter((entry) => {
            const offset = entry.id === requestId ? 0 : Number(/#(\d+)$/.exec(entry.id)?.[1] ?? 0);
            return Boolean(files[offset] ?? files[0]);
          })
          .map((entry) => entry.id);
        setHistory((prev) => {
          const next = prev.map((entry) => {
            if (entry.requestId !== requestId) return entry;
            const offset = entry.id === requestId ? 0 : Number(/#(\d+)$/.exec(entry.id)?.[1] ?? 0);
            const url = files[offset] ?? files[0];
            return {
              ...entry,
              status: "completed" as const,
              urls: url ? [url] : entry.urls,
              error: undefined,
              providerJobId: result.job.providerJobId ?? entry.providerJobId,
              costUsd: result.job.costUsd ?? entry.costUsd,
            };
          });
          void saveHistory(next);
          return next;
        });
        markFresh(recovered);
      } catch (caught) {
        setError(describeError(caught));
      }
    },
    [markFresh],
  );

  /* Saved one at a time on purpose: browsers throttle a burst of downloads into
     a single "allow multiple files?" prompt and drop the rest, and a sequence is
     the only version that can report how far it got. */
  const downloadPicked = useCallback(async () => {
    const files = pickedRecords.filter((record) => record.urls[0]);
    if (files.length === 0) return;
    setSaving({ done: 0, total: files.length });
    let refused = 0;
    for (const [index, record] of files.entries()) {
      const ok = await saveFile(record.urls[0]!, fileNameFor(record, index));
      if (!ok) refused++;
      setSaving({ done: index + 1, total: files.length });
    }
    setSaving(null);
    if (refused > 0) {
      setError(
        refused === files.length
          ? "The platform’s CDN refused the read, so nothing could be saved. Open a run to save it from the browser instead."
          : `${refused} of ${files.length} files could not be saved — the platform’s CDN refused the read. Open those runs to save them from the browser.`,
      );
    }
  }, [pickedRecords]);

  /* An empty-gallery starter loads the composer and hands the visitor the
     caret; pressing Generate stays their call. */
  const applyStarter = useCallback(
    (text: string) => {
      (surface === "image" ? useImagePrompt : useVideoPrompt).getState().setText(text);
      setError(null);
      setFocusNonce((n) => n + 1);
    },
    [surface],
  );

  const openViewer = useCallback((id: string) => setViewerId(id), []);
  const openKeys = useCallback(() => setKeysOpen(true), []);
  const runGenerate = useCallback(() => void generate(), [generate]);
  const downloadSelection = useCallback(() => void downloadPicked(), [downloadPicked]);
  const dismissDeleted = useCallback(() => setDeleted(null), []);
  const viewerItem = viewerId
    ? (history.find((record) => record.id === viewerId && record.status !== "running") ?? null)
    : null;

  /* The walk follows the scope on screen, not the whole log: arrowing out of
     the viewer never lands on a run the grid behind it is not showing. At
     either end there is no neighbour to hand down, and the step goes quiet. */
  const viewable = useMemo(
    () => visible.filter((record) => record.status !== "running"),
    [visible],
  );
  const prevRun = viewerId ? stepRun(viewable, viewerId, -1) : null;
  const nextRun = viewerId ? stepRun(viewable, viewerId, 1) : null;

  const runsHere = useMemo(
    () => runs.filter((active) => view === "assets" || active.surface === view),
    [runs, view],
  );
  const busy = runs.length > 0 || history.some((record) => record.status === "running");

  /* One line for the shared header. */
  const providerReady = Boolean(health?.openrouter.configured);
  const providerLabel = health?.openrouter.configured ? "OpenRouter" : "Add key";

  return (
    <div className={`ohf ${fontClassName}`} style={{ "--ohf-grain": GRAIN_URI } as React.CSSProperties}>
      <div className="app-frame">
        <AppHeader
          active="studio"
          provider={providerLabel}
          providerReady={providerReady}
          busy={busy}
          onOpenProviders={openKeys}
        />

        <div className="app-frame-body">
          <div className="ohf-shell">
            <main className="ohf-main">
              <Topbar view={view} onView={switchView} />

              <Gallery
                view={view}
                surface={surface}
                items={visible}
                runs={runsHere}
                freshIds={freshIds}
                picked={pickedSet}
                onOpen={openViewer}
                onPick={togglePick}
                onReuse={retry}
                onFavorite={toggleFavorite}
                onDownload={downloadRun}
                onDelete={deleteRun}
                onRecover={recoverRun}
                onStarter={applyStarter}
                galleryRef={galleryRef}
              />

              <Composer
                surface={surface}
                model={model}
                generating={busy}
                error={error}
                focusNonce={focusNonce}
                history={history}
                selecting={selected.length > 0}
                selection={
                  <SelectionBar
                    records={pickedRecords}
                    saving={saving}
                    onDownload={downloadSelection}
                    onFavorite={favoritePicked}
                    onDelete={deletePicked}
                    onClose={clearPicked}
                  />
                }
                onError={setError}
                onGenerate={runGenerate}
                notice={
                  deleted && (
                    <UndoBar
                      records={deleted}
                      onUndo={restoreDeleted}
                      onDismiss={dismissDeleted}
                    />
                  )
                }
              />
            </main>

            {viewerItem && (
              <Viewer
                item={viewerItem}
                onPrev={prevRun ? () => setViewerId(prevRun.id) : undefined}
                onNext={nextRun ? () => setViewerId(nextRun.id) : undefined}
                onClose={() => setViewerId(null)}
                onReuse={() => retry(viewerItem)}
                onFavorite={() => toggleFavorite(viewerItem)}
                /* The viewer is released along with the run, so undoing the
                   delete restores it to the grid and not back over the studio. */
                onDelete={() => {
                  setViewerId(null);
                  deleteRun(viewerItem);
                }}
              />
            )}
            {keysOpen && (
              <ProvidersModal
                health={health}
                onClose={() => setKeysOpen(false)}
                onSaved={() => {
                  void refreshHealth();
                  setKeysOpen(false);
                  setError(null);
                }}
                onCleared={() => {
                  void refreshHealth();
                  setKeysOpen(false);
                }}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* Deletion's receipt, in the strip the composer already reserves for the
   generation error — the studio gains no second floating layer. The hairline
   drains across the bar so the window to change your mind is visible, not
   guessed at. */
function UndoBar({
  records,
  onUndo,
  onDismiss,
}: {
  records: RunRecord[];
  onUndo: () => void;
  onDismiss: () => void;
}) {
  const one = records.length === 1 ? records[0] : null;
  /* The words name the run to the person who wrote them; the model does not —
     a grid made on one model reads back as the same label over and over. Runs
     submitted without a prompt keep the model as their only name. The verb
     leads so a long prompt loses its tail to the ellipsis, not the sentence. */
  const subject = one
    ? one.prompt
      ? `“${one.prompt}”`
      : `${one.modelLabel} run`
    : `${records.length} runs`;

  return (
    <div className="ohf-undo" role="status">
      <span
        className="ohf-undo-drain"
        style={{ animationDuration: `${UNDO_MS}ms` }}
        aria-hidden
      />
      <span className="ohf-undo-text">{`Deleted ${subject}`}</span>
      <button type="button" className="ohf-undo-act" onClick={onUndo}>
        <UndoIcon />
        Undo
      </button>
      <button
        type="button"
        className="ohf-icon-btn ohf-icon-btn--ghost"
        aria-label="Dismiss"
        onClick={onDismiss}
      >
        <CloseIcon size={12} />
      </button>
    </div>
  );
}
