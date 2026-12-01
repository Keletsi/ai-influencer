import { Check, Download, Mic, Music2, ScanLine, Upload, WandSparkles } from "lucide-react";

import { cn } from "@/lib/utils";
import type { SoundStage } from "./types";

const STEPS = [
  { label: "Upload", icon: Upload },
  { label: "Analyze", icon: ScanLine },
  { label: "Plan", icon: WandSparkles },
  { label: "Voice", icon: Mic },
  { label: "Score", icon: Music2 },
  { label: "Export", icon: Download },
];

function indexFor(status: SoundStage): number {
  switch (status) {
    case "idle":
    case "uploading":
      return 0;
    case "analyzing":
      return 1;
    case "planning":
      return 2;
    case "ready":
    case "voicing":
    case "error":
      return 3;
    case "scoring":
      return 4;
    case "mixing":
    case "done":
      return 5;
    default:
      return 0;
  }
}

interface StageRailProps {
  status: SoundStage;
  busy?: boolean;
}

export function StageRail({ status, busy = false }: StageRailProps) {
  const current = indexFor(status);
  const complete = status === "done";

  return (
    <div className="ss-rail" role="list" aria-label="Production stages">
      <div className="ss-rail-fill" style={{ width: complete ? "100%" : `${(current / (STEPS.length - 1)) * 100}%` }} />
      {STEPS.map((step, i) => {
        const state = complete || i < current ? "done" : i === current ? "active" : "todo";
        const Icon = state === "done" ? Check : step.icon;
        return (
          <div
            key={step.label}
            className="ss-rail-step"
            data-state={state}
            role="listitem"
            aria-current={state === "active" ? "step" : undefined}
          >
            <span className={cn("ss-rail-dot", busy && state === "active" && "animate-pulse")}>
              <Icon size={15} strokeWidth={2.2} />
            </span>
            <span className="ss-rail-label">{step.label}</span>
          </div>
        );
      })}
    </div>
  );
}
