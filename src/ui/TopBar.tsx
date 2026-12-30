import { BUILTIN_PRESET_IDS, isBuiltinPresetId, PRESET_LABELS } from '../physics/presets';
import { useSimulationStore } from '../state/store';
import { Logo } from './Logo';
import { PlaybackControls } from './Timeline';
import '../styles/transport.css';
import {
  DownloadIcon,
  FolderOpenIcon,
  InfoIcon,
  SaveIcon,
  SlidersIcon,
} from './icons';

interface TopBarProps {
  setupOpen: boolean;
  onOpenSetup: () => void;
  onAbout?: () => void;
}

export function TopBar({ setupOpen, onOpenSetup, onAbout }: TopBarProps) {
  const scenario = useSimulationStore((state) => state.scenario);
  const result = useSimulationStore((state) => state.result);
  const loading = useSimulationStore((state) => state.loading);
  const ioBusy = useSimulationStore((state) => state.ioBusy);
  const applyPreset = useSimulationStore((state) => state.applyPreset);
  const exportCsv = useSimulationStore((state) => state.exportCsv);
  const saveScenario = useSimulationStore((state) => state.saveScenario);
  const loadScenario = useSimulationStore((state) => state.loadScenario);
  const busy = loading || ioBusy;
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
          <select className="select" value={scenario.preset} disabled={busy} aria-label="Mission preset"
            onChange={(event) => {
              const id = event.currentTarget.value;
              if (isBuiltinPresetId(id)) void applyPreset(id);
              else onOpenSetup();
            }}>
            {BUILTIN_PRESET_IDS.map((id) => <option key={id} value={id}>{PRESET_LABELS[id]}</option>)}
            <option value="custom">{scenario.preset === 'custom' ? 'Custom' : 'Custom…'}</option>
          </select>
        </label>
        <button
          type="button"
          className={`btn btn--primary${setupOpen ? ' is-active' : ''}`}
          onClick={onOpenSetup}
          disabled={ioBusy}
          aria-haspopup="dialog"
          aria-expanded={setupOpen}
          aria-controls="mission-drawer"
          title="Open mission setup"
        >
          <SlidersIcon size={15} />
          <span>Mission setup</span>
        </button>
      </div>

      <PlaybackControls compact disabled={!result || loading} />

      <div className="topbar-spacer" />

      <div className="topbar-right">
        <button type="button" className="btn btn--ghost" title="Export telemetry as CSV"
          aria-label="Export telemetry as CSV" disabled={busy || !result}
          onClick={() => void exportCsv()}>
          <DownloadIcon size={15} />
          <span className="btn-label">Export</span>
        </button>
        <button type="button" className="btn btn--ghost" title="Save scenario as JSON"
          aria-label="Save scenario as JSON" disabled={busy} onClick={() => void saveScenario()}>
          <SaveIcon size={15} />
          <span className="btn-label">Save</span>
        </button>
        <button type="button" className="btn btn--ghost" title="Load scenario JSON"
          aria-label="Load scenario JSON" disabled={busy} onClick={() => void loadScenario()}>
          <FolderOpenIcon size={15} />
          <span className="btn-label">Load</span>
        </button>
        <button type="button" className="icon-btn" title="About REENTRY" aria-label="About REENTRY"
          disabled={!onAbout} onClick={onAbout}>
          <InfoIcon size={16} />
        </button>
      </div>
    </header>
  );
}
