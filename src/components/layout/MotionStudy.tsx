import "./motion-study.css";

/**
 * A hand-drawn motion study for the hero card.
 *
 * No stock footage and no generated media: the frame stack, light, grid and
 * kinetic type are CSS and markup. It gives the motion page a living visual
 * without shipping another video file.
 */
export function MotionStudy() {
  return (
    <div
      className="motion-study"
      role="img"
      aria-label="An original motion study: layered frames, light, a scan line and kinetic type."
    >
      <div className="ms-noise" />
      <div className="ms-glow ms-glow-a" />
      <div className="ms-glow ms-glow-b" />
      <div className="ms-grid" />

      <div className="ms-rings">
        <span className="ms-ring ms-ring-a" />
        <span className="ms-ring ms-ring-b" />
      </div>

      <div className="ms-frames">
        {[0, 1, 2, 3].map((index) => (
          <div className={`ms-frame ms-frame-${index}`} key={index}>
            <span className="ms-arch" />
            <span className="ms-tick" />
          </div>
        ))}
      </div>

      <div className="ms-type">
        <span className="ms-eyebrow">A study in</span>
        <span className="ms-title">MOTION</span>
        <span className="ms-sub">LIGHT / FORM / TIME</span>
      </div>

      <div className="ms-scan" />
      <div className="ms-meta">
        <span>STUDY 01</span>
        <span>24 FPS</span>
      </div>
    </div>
  );
}
