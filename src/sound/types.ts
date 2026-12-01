/** Types for the Sound Studio feature. Kept separate from the generation
 *  catalog so the existing studio/motion wiring is never touched. */

export type SoundStage =
  | "idle"
  | "uploading"
  | "analyzing"
  | "planning"
  | "ready"
  | "voicing"
  | "scoring"
  | "mixing"
  | "done"
  | "error";

export interface Hotspot {
  x: number; // 0..1 relative to the frame width
  y: number; // 0..1 relative to the frame height
  label: string;
}

export interface Scene {
  id: string;
  start: number;
  end: number;
  label: string;
  detectedText: string;
  caption: string;
  hotspot?: Hotspot;
  /** Data URL, held in memory only — never persisted to localStorage. */
  thumbnail?: string;
}

export interface Beat {
  sceneId: string;
  start: number;
  end: number;
  caption: string;
  voText: string;
  musicMood: string;
}

export interface SoundProject {
  id: string;
  name: string;
  videoUrl: string;
  duration: number;
  goal: string;
  voice: string;
  scenes: Scene[];
  beats: Beat[];
  status: SoundStage;
  error?: string;
  outputUrl?: string;
  visionFallback?: boolean;
  planModel?: string;
  createdAt: number;
}
