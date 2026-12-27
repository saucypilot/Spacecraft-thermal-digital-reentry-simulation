import { PlayIcon, RestartIcon } from './icons';

/** Placeholder timeline bar: transport, scrubber rail and time readout. */
export function Timeline() {
  return (
    <footer className="timeline" aria-label="Mission timeline">
      <div className="timeline-controls">
        <button type="button" className="icon-btn" title="Restart mission" aria-label="Restart mission">
          <RestartIcon size={17} />
        </button>
        <button type="button" className="play-btn play-btn--lg" title="Play" aria-label="Play">
          <PlayIcon size={18} />
        </button>
        <div className="speed-note">
          <span className="speed-note__value">1×</span>
          <span className="speed-note__label">playback</span>
        </div>
      </div>

      <div className="timeline-track">
        <div className="timeline-marks" aria-hidden="true">
          <span className="timeline-mark" style={{ left: '0%' }}>
            <i className="marker-dot marker-dot--info" />
            <span>Entry interface</span>
          </span>
          <span className="timeline-mark timeline-mark--right" style={{ right: '0%' }}>
            <i className="marker-dot marker-dot--info" />
            <span>Drogue deploy</span>
          </span>
        </div>
        <div className="timeline-rail" role="slider" aria-label="Mission time" aria-valuemin={0} aria-valuemax={0} aria-valuenow={0} aria-disabled="true" tabIndex={-1}>
          <div className="timeline-rail__fill" style={{ width: '0%' }} />
          <div className="timeline-knob" style={{ left: '0%' }} />
        </div>
        <div className="timeline-foot">
          <span>Heat pulse</span>
          <span className="timeline-hint">Scrub the mission after a trajectory loads</span>
        </div>
      </div>

      <div className="timeline-readout">
        <span className="timeline-time">T+ 00:00.0</span>
        <span className="timeline-total">/ 00:00.0</span>
      </div>
    </footer>
  );
}
