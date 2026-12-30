import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { turbulentFactorAtAltitude } from '../physics/heating';
import { createScalarSample, sampleAblating, sampleScalars } from '../physics/sample';
import { playback } from '../state/playback';
import { useSimulationStore } from '../state/store';
import { usePlaybackTime } from '../state/usePlaybackTime';
import { CloseupRenderer, shockIntensity, type CloseupCamera } from '../viz/CloseupRenderer';
import { THERMAL_STOPS } from '../viz/closeupMaterials';
import { FlameIcon } from './icons';
import { PanelHeader } from './PanelHeader';
import '../styles/closeup.css';

const PRESETS: CloseupCamera[] = ['chase', 'front', 'side'];
const lowTemperature = THERMAL_STOPS[0][0];
const highTemperature = THERMAL_STOPS[THERMAL_STOPS.length - 1][0];
const ramp = THERMAL_STOPS.map(([temp, color]) =>
  `${color} ${(temp - lowTemperature) / (highTemperature - lowTemperature) * 100}%`).join(', ');

function CloseupHud() {
  const result = useSimulationStore((state) => state.result);
  const time = usePlaybackTime();
  if (!result) return null;
  const sample = sampleScalars(result, time, createScalarSample());
  const intensity = shockIntensity(sample.mach, sample.qTotalStag);
  const regime = sample.mach >= 5 ? 'Hypersonic' : sample.mach >= 1.2 ? 'Supersonic' :
    sample.mach >= 0.8 ? 'Transonic' : 'Subsonic';
  const turbulent = turbulentFactorAtAltitude(
    sample.density, sample.velocity, sample.altitude, result.scenario.vehicle.baseRadius,
  ) > 1.05;

  return (
    <>
      <div className="closeup-glow" style={{ opacity: intensity }} aria-hidden="true" />
      <div className="hud hud--tl">
        <span className="hud-chip">{regime}</span>
      </div>
      <div className="closeup-badges">
        {turbulent && <span className="hud-chip">Turbulent</span>}
        {sampleAblating(result, time) && <span className="hud-chip">Ablating</span>}
      </div>
      <div className="closeup-instruments">
        <div className="closeup-readouts">
          <span className="hud-chip">q<sub>s</sub> <b data-closeup-flux>{(sample.qTotalStag / 1e6).toFixed(3)}</b> MW/m²</span>
          <span className="hud-chip">T<sub>s</sub> <b>{sample.surfaceTemp.toFixed(0)}</b> K</span>
          <span className="hud-chip">Shock δ <b>{intensity > 0 ? `${sample.shockStandoff.toFixed(2)} m` : '—'}</b></span>
          <span className="hud-chip">Mach <b>{sample.mach.toFixed(1)}</b></span>
          <span className="hud-chip">AoA <b>{result.scenario.entry.angleOfAttackDeg.toFixed(1)}°</b></span>
          <span className="hud-chip">Bank <b>{(sample.bank * 180 / Math.PI).toFixed(0)}°</b></span>
        </div>
        <div className="closeup-legend" aria-label={`Surface temperature: ${lowTemperature} to ${highTemperature} kelvin`}>
          <span>Shield temperature</span>
          <div className="closeup-ramp" style={{ '--thermal-ramp': `linear-gradient(90deg, ${ramp})` } as CSSProperties} />
          <div className="closeup-ramp-ticks"><span>{lowTemperature} K</span><span>{highTemperature} K</span></div>
          <small>Recession ×8 (capped)</small>
        </div>
      </div>
    </>
  );
}

export function CloseupViewport({ maximized, onToggleMaximize }: {
  maximized: boolean;
  onToggleMaximize: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const renderer = useRef<CloseupRenderer | null>(null);
  const [camera, setCamera] = useState<CloseupCamera | null>('chase');
  const [unavailable, setUnavailable] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const hasResult = useSimulationStore((state) => !!state.result);
  const controlsDisabled = unavailable || contextLost;

  function chooseCamera(preset: CloseupCamera) {
    renderer.current?.setCamera(preset);
    setCamera(preset);
  }

  useEffect(() => {
    if (!host.current) return;
    let view: CloseupRenderer;
    try {
      view = new CloseupRenderer(host.current, () => chooseCamera('chase'), () => setCamera(null), setContextLost);
    } catch {
      setUnavailable(true);
      return;
    }
    renderer.current = view;
    const unsubscribeStore = useSimulationStore.subscribe((state, previous) => {
      if (state.result !== previous.result) view.setResult(state.result, playback.time);
    });
    const unsubscribeFrame = playback.subscribeFrame(view.update);
    view.setResult(useSimulationStore.getState().result, playback.time);
    return () => {
      unsubscribeStore();
      unsubscribeFrame();
      view.dispose();
      renderer.current = null;
    };
  }, []);

  return (
    <>
      <PanelHeader
        title="Close-up" subtitle="Thermal response" tone="heat" icon={<FlameIcon size={15} />}
        maximized={maximized} onToggleMaximize={onToggleMaximize}
        actions={
          <div className="closeup-camera" role="group" aria-label="Close-up camera">
            {PRESETS.map((preset) => (
              <button type="button" key={preset} onClick={() => chooseCamera(preset)}
                aria-pressed={camera === preset} disabled={controlsDisabled}>{preset}</button>
            ))}
            <button type="button" onClick={() => chooseCamera('chase')} disabled={controlsDisabled}>Reset</button>
          </div>
        }
      />
      <div className="panel-body">
        <div className="viewport viewport--closeup">
          <div className="viewport-stage closeup-stage">
            <div ref={host} className="closeup-canvas" role="group" tabIndex={controlsDisabled ? -1 : 0}
              aria-label="Capsule camera. Use arrow keys to orbit and plus or minus to zoom."
              title="Drag or use arrow keys to orbit; scroll or use +/− to zoom; double-click to reset." />
            {unavailable && <div className="closeup-status" role="status">3D close-up requires WebGL 2.</div>}
            {contextLost && <div className="closeup-status" role="status">Waiting for the graphics context to recover…</div>}
            {!controlsDisabled && !hasResult && <div className="closeup-status">Awaiting trajectory</div>}
            <CloseupHud />
          </div>
        </div>
      </div>
    </>
  );
}
