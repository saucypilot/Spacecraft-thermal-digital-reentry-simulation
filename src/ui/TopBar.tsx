import { Logo } from './Logo';
import {
  DownloadIcon,
  FolderOpenIcon,
  InfoIcon,
  PlayIcon,
  RestartIcon,
  SaveIcon,
  SlidersIcon,
} from './icons';

interface TopBarProps {
  setupOpen: boolean;
  onOpenSetup: () => void;
}

export function TopBar({ setupOpen, onOpenSetup }: TopBarProps) {
  return (
    <header className="topbar">
      <div className="brand">
        <Logo size={30} />
        <div className="brand-text">
          <span className="brand-name">REENTRY</span>
          <span className="brand-tag">Spacecraft Thermal Digital Twin</span>
        </div>
      </div>

      <div className="topbar-sep" aria-hidden="true" />

      <div className="topbar-group">
        <label className="select-wrap">
          <span className="mini-label">Mission</span>
          <select className="select" defaultValue="apollo-lunar" aria-label="Mission preset">
            <option value="apollo-lunar">Apollo lunar return</option>
            <option value="leo-return">LEO station return</option>
            <option value="skip-entry">Lifting skip entry</option>
          </select>
        </label>
        <button
          type="button"
          className={`btn btn--primary${setupOpen ? ' is-active' : ''}`}
          onClick={onOpenSetup}
          aria-expanded={setupOpen}
          aria-controls="mission-drawer"
          title="Open mission setup"
        >
          <SlidersIcon size={15} />
          <span>Mission setup</span>
        </button>
      </div>

      <div className="transport" role="group" aria-label="Playback controls">
        <button type="button" className="icon-btn" title="Restart" aria-label="Restart">
          <RestartIcon size={16} />
        </button>
        <button type="button" className="play-btn" title="Play" aria-label="Play">
          <PlayIcon size={15} />
        </button>
        <select
          className="select select--speed"
          defaultValue="1"
          aria-label="Playback speed"
          title="Playback speed (1× = full flight in 60 s)"
        >
          <option value="0.25">0.25×</option>
          <option value="0.5">0.5×</option>
          <option value="1">1×</option>
          <option value="2">2×</option>
          <option value="4">4×</option>
        </select>
      </div>

      <div className="topbar-spacer" />

      <div className="topbar-right">
        <button type="button" className="btn btn--ghost" title="Export telemetry as CSV">
          <DownloadIcon size={15} />
          <span className="btn-label">Export</span>
        </button>
        <button type="button" className="btn btn--ghost" title="Save scenario as JSON">
          <SaveIcon size={15} />
          <span className="btn-label">Save</span>
        </button>
        <button type="button" className="btn btn--ghost" title="Load scenario JSON">
          <FolderOpenIcon size={15} />
          <span className="btn-label">Load</span>
        </button>
        <button type="button" className="icon-btn" title="About REENTRY" aria-label="About REENTRY">
          <InfoIcon size={16} />
        </button>
      </div>
    </header>
  );
}
