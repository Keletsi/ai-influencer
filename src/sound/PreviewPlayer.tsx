import type { RefObject } from "react";

import type { Hotspot } from "./types";

interface PreviewPlayerProps {
  videoUrl: string;
  caption?: string;
  hotspot?: Hotspot;
  videoRef: RefObject<HTMLVideoElement>;
  onTimeUpdate: (time: number) => void;
  onLoadedMetadata: (duration: number) => void;
}

export function PreviewPlayer({
  videoUrl,
  caption,
  hotspot,
  videoRef,
  onTimeUpdate,
  onLoadedMetadata,
}: PreviewPlayerProps) {
  return (
    <div className="ss-preview">
      <video
        ref={videoRef}
        src={videoUrl}
        controls
        playsInline
        preload="metadata"
        onTimeUpdate={(e) => onTimeUpdate(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) onLoadedMetadata(d);
        }}
      />
      {caption ? <div className="ss-cap">{caption}</div> : null}
      {hotspot ? (
        <span
          className="ss-hotspot"
          style={{ left: `${hotspot.x * 100}%`, top: `${hotspot.y * 100}%` }}
          title={hotspot.label || "Clickable marker"}
        />
      ) : null}
    </div>
  );
}
