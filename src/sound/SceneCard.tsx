import { Captions, FileVideo, MousePointerClick } from "lucide-react";

import { cn } from "@/lib/utils";
import type { Scene } from "./types";

interface SceneCardProps {
  scene: Scene;
  index: number;
  active?: boolean;
  onCaptionChange: (caption: string) => void;
  onSeek: (time: number) => void;
}

export function SceneCard({ scene, index, active, onCaptionChange, onSeek }: SceneCardProps) {
  return (
    <article
      className={cn("ss-panel overflow-hidden transition-shadow", active && "ring-2 ring-primary/40")}
    >
      <button
        type="button"
        className="relative block aspect-video w-full overflow-hidden bg-muted"
        onClick={() => onSeek(scene.start)}
        aria-label={`Play from ${scene.label}`}
      >
        {scene.thumbnail ? (
          <img
            src={scene.thumbnail}
            alt={scene.label}
            className="h-full w-full object-cover transition-transform duration-300 hover:scale-[1.03]"
          />
        ) : (
          <span className="flex h-full w-full items-center justify-center text-muted-foreground">
            <FileVideo className="h-7 w-7" />
          </span>
        )}
        <span className="absolute left-2 top-2 rounded-md bg-black/65 px-1.5 py-0.5 font-mono text-[10px] text-white">
          {scene.start.toFixed(1)}–{scene.end.toFixed(1)}s
        </span>
        <span className="absolute bottom-2 left-2 rounded-md bg-white/90 px-1.5 py-0.5 text-[10px] font-semibold text-slate-800">
          #{index + 1}
        </span>
        {scene.hotspot ? (
          <span
            className="ss-hotspot"
            style={{ left: `${scene.hotspot.x * 100}%`, top: `${scene.hotspot.y * 100}%` }}
            title={scene.hotspot.label || "Clickable marker"}
          />
        ) : null}
      </button>

      <div className="space-y-2.5 p-3">
        <p className="line-clamp-2 text-xs font-semibold text-foreground">{scene.label}</p>
        {scene.detectedText ? (
          <p className="line-clamp-2 rounded-md bg-muted/60 px-2 py-1 text-[11px] leading-relaxed text-muted-foreground">
            On screen: “{scene.detectedText}”
          </p>
        ) : null}
        {scene.hotspot?.label ? (
          <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <MousePointerClick className="h-3 w-3 text-[color:#f08720]" />
            {scene.hotspot.label}
          </p>
        ) : null}
        <label className="block">
          <span className="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            <Captions className="h-3 w-3" /> Caption
          </span>
          <input
            className="ss-input"
            value={scene.caption}
            maxLength={90}
            placeholder="Short on-screen caption"
            onChange={(e) => onCaptionChange(e.target.value)}
          />
        </label>
      </div>
    </article>
  );
}
