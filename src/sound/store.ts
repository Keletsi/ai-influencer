import { create } from "zustand";
import { persist } from "zustand/middleware";

import { browserStorage } from "../generation/stores/browser-storage";
import type { Beat, Scene, SoundProject, SoundStage } from "./types";

interface SoundState {
  project: SoundProject | null;
  setProject: (project: SoundProject) => void;
  patch: (patch: Partial<SoundProject>) => void;
  setStatus: (status: SoundStage, error?: string) => void;
  setScenes: (scenes: Scene[], fallback?: boolean) => void;
  setBeats: (beats: Beat[], model?: string) => void;
  updateScene: (id: string, patch: Partial<Scene>) => void;
  updateBeat: (index: number, patch: Partial<Beat>) => void;
  reset: () => void;
}

const stripThumbs = (scenes: Scene[]): Scene[] =>
  scenes.map(({ thumbnail: _thumbnail, ...rest }) => rest);

const EMPTY: SoundProject = {
  id: "",
  name: "",
  videoUrl: "",
  duration: 0,
  goal: "",
  voice: "en-ZA-LukeNeural",
  scenes: [],
  beats: [],
  status: "idle",
  createdAt: 0,
};

export const useSound = create<SoundState>()(
  persist(
    (set) => ({
      project: null,

      setProject: (project) => set({ project }),

      patch: (patch) =>
        set((state) => (state.project ? { project: { ...state.project, ...patch } } : state)),

      setStatus: (status, error) =>
        set((state) =>
          state.project
            ? { project: { ...state.project, status, error: error ?? undefined } }
            : state,
        ),

      setScenes: (scenes, fallback = false) =>
        set((state) =>
          state.project
            ? {
                project: {
                  ...state.project,
                  scenes,
                  visionFallback: fallback,
                },
              }
            : state,
        ),

      setBeats: (beats, model) =>
        set((state) =>
          state.project
            ? {
                project: {
                  ...state.project,
                  beats,
                  planModel: model ?? state.project.planModel,
                },
              }
            : state,
        ),

      updateScene: (id, patch) =>
        set((state) =>
          state.project
            ? {
                project: {
                  ...state.project,
                  scenes: state.project.scenes.map((scene) =>
                    scene.id === id ? { ...scene, ...patch } : scene,
                  ),
                },
              }
            : state,
        ),

      updateBeat: (index, patch) =>
        set((state) =>
          state.project
            ? {
                project: {
                  ...state.project,
                  beats: state.project.beats.map((beat, i) =>
                    i === index ? { ...beat, ...patch } : beat,
                  ),
                },
              }
            : state,
        ),

      reset: () => set({ project: null }),
    }),
    {
      name: "soundstudio.project.v1",
      storage: browserStorage(),
      /* Data-URL thumbnails are large; keep them in memory for the session
         only so localStorage never fills up. */
      partialize: (state) => ({
        project: state.project
          ? { ...state.project, scenes: stripThumbs(state.project.scenes) }
          : null,
      }),
    },
  ),
);

export { EMPTY as EMPTY_SOUND_PROJECT };
