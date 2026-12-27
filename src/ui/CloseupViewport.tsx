import { FlameIcon } from './icons';

/** Placeholder shell for the close-up thermal viewport (real Three.js scene arrives with the visualization phase). */
export function CloseupViewport() {
  return (
    <div className="viewport viewport--closeup" role="img" aria-label="Close-up thermal view — awaiting trajectory">
      <div className="viewport-stage">
        <div className="stage-grid stage-grid--closeup" aria-hidden="true" />
        <div className="stage-glow stage-glow--heat" aria-hidden="true" />
        <div className="viewport-empty">
          <div className="empty-glyph empty-glyph--heat">
            <FlameIcon size={30} />
          </div>
          <div className="empty-title">Thermal close-up</div>
          <p className="empty-text">
            Bow shock, surface heating and heat-shield recession render here as the capsule flies its entry
            trajectory.
          </p>
        </div>
        <div className="hud hud--tl">
          <span className="hud-chip">
            <span className="hud-key">State</span> Standby
          </span>
        </div>
        <div className="hud hud--bl">
          <span className="hud-chip">
            q<sub>s</sub> <b>—</b> MW/m²
          </span>
          <span className="hud-chip">
            T<sub>s</sub> <b>—</b> K
          </span>
          <span className="hud-chip">
            Δ<sub>shock</sub> <b>—</b> m
          </span>
          <span className="hud-chip">
            Mach <b>—</b>
          </span>
        </div>
      </div>
    </div>
  );
}
