import { Mic } from "lucide-react";

import { cn } from "@/lib/utils";
import type { Beat, Scene } from "./types";

interface TimelineProps {
  scenes: Scene[];
  beats: Beat[];
  duration: number;
  currentTime: number;
  onSeek: (time: number) => void;
  live?: boolean;
}

export function Timeline({ scenes, beats, duration, currentTime, onSeek, live = false }: TimelineProps) {
  const safeDuration = duration > 0 ? duration : 1;
  const playhead = Math.min(100, Math.max(0, (currentTime / safeDuration) * 100));

  return (
    <div className={cn("ss-timeline", live && "ss-timeline-live")}>
      <div className="ss-timeline-track">
        {scenes.map((scene, i) => {
          const span = Math.max(0.1, scene.end - scene.start);
          const beat = beats.find((b) => b.sceneId === scene.id) ?? beats[i];
          const active = currentTime >= scene.start && currentTime < scene.end;
          return (
            <div
              key={scene.id}
              className="ss-seg"
              data-active={active}
              style={{ flexGrow: span }}
              role="button"
              tabIndex={0}
              aria-label={`Jump to ${scene.label} at ${scene.start.toFixed(1)} seconds`}
              onClick={() => onSeek(scene.start)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSeek(scene.start);
                }
              }}
            >
              {beat?.voText ? (
                <span className="ss-seg-vo">
                  <Mic size={9} strokeWidth={2.4} /> VO
                </span>
              ) : null}
              <span className="ss-seg-caption">{beat?.caption || scene.label}</span>
            </div>
          );
        })}
        <div className="ss-playhead" style={{ left: `${playhead}%` }} />
      </div>
    </div>
  );
}
