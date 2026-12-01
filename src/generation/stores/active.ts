import { create } from "zustand";
import { persist } from "zustand/middleware";

import { DEFAULT_MODEL, getModel, modelsFor } from "../catalog";
import type { Mode, Surface } from "../catalog/types";
import { browserStorage } from "./browser-storage";

/** Results one press of Generate produces. Models that do not carry a count of
    their own are submitted once per result — every unit is a real platform
    request — so the ceiling is deliberately small. */
export const MAX_BATCH = 4;

type ActiveState = {
  surface: Surface;
  model: string;
  /** The job the composer is asking for. It always sits inside the selected
      model's own modes; picking a mode with no model behind it falls back to
      the current model rather than leaving the studio in an impossible state. */
  mode: Mode;
  batch: number;
  setModel: (id: string) => void;
  setMode: (mode: Mode) => void;
  setBatch: (count: number) => void;
};

export const useActive = create<ActiveState>()(
  persist(
    (set) => ({
      surface: "video",
      model: DEFAULT_MODEL,
      mode: "text-to-video",
      batch: 1,
      setModel: (id) => {
        const model = getModel(id);
        set((state) => {
          const mode = model.modes.includes(state.mode) ? state.mode : model.modes[0]!;
          return state.model === model.id && state.surface === model.surface && state.mode === mode
            ? state
            : { model: model.id, surface: model.surface, mode };
        });
      },
      setMode: (mode) =>
        set((state) => {
          const current = getModel(state.model);
          if (current.modes.includes(mode)) return state.mode === mode ? state : { mode };
          /* Mode chips span both surfaces: pressing "text to image" from a
             video model opens an image model rather than doing nothing. */
          const next = modelsFor({ mode })[0];
          return next ? { mode, model: next.id, surface: next.surface } : state;
        }),
      setBatch: (count) =>
        set((state) => {
          const batch = Math.min(MAX_BATCH, Math.max(1, Math.round(count)));
          return state.batch === batch ? state : { batch };
        }),
    }),
    {
      name: "openhiggsfield.active.v3",
      storage: browserStorage(),
      partialize: (state) => ({
        surface: state.surface,
        model: state.model,
        mode: state.mode,
        batch: state.batch,
      }),
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        try {
          const model = getModel(state.model);
          if (!model.modes.includes(state.mode)) state.setMode(model.modes[0]!);
        } catch {
          state.setModel(DEFAULT_MODEL);
        }
      },
    },
  ),
);
