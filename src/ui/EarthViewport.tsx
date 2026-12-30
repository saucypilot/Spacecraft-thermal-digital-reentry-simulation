import { useEffect, useRef, useState } from 'react';
import { createScalarSample, sampleScalars } from '../physics/sample';
import { toKm } from '../physics/units';
import { playback } from '../state/playback';
import { useSimulationStore } from '../state/store';
import { usePlaybackTime } from '../state/usePlaybackTime';
import { EarthRenderer } from '../viz/EarthRenderer';
import { GlobeIcon } from './icons';
import { PanelHeader } from './PanelHeader';
import '../styles/earth.css';

const dayMap = new URL('../assets/earth-day.jpg', import.meta.url).href;

function EarthReadouts() {
  const result = useSimulationStore((state) => state.result);
  const time = usePlaybackTime();
  if (!result) return null;
  const sample = sampleScalars(result, time, createScalarSample());
  return (
    <div className="hud hud--tl earth-readouts">
      <span className="hud-chip">ALT <b data-earth-altitude>{toKm(sample.altitude).toFixed(1)}</b> km</span>
      <span className="hud-chip">DOWNRANGE <b>{toKm(sample.downrange).toFixed(0)}</b> km</span>
    </div>
  );
}

export function EarthViewport({ maximized, onToggleMaximize }: {
  maximized: boolean;
  onToggleMaximize: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLDivElement>(null);
  const renderer = useRef<EarthRenderer | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const [interfaceVisible, setInterfaceVisible] = useState(true);
  const { earthScale, follow } = useSimulationStore((state) => state.viewOptions);
  const setScale = useSimulationStore((state) => state.setEarthScale);
  const setFollow = useSimulationStore((state) => state.setEarthFollow);
  const hasResult = useSimulationStore((state) => !!state.result);
  const disabled = unavailable || contextLost;
  const exaggerated = earthScale === 'exaggerated';

  function resetView() {
    if (follow) setFollow(false);
    else renderer.current?.resetView();
  }

  useEffect(() => {
    if (!host.current || !label.current) return;
    let view: EarthRenderer;
    try {
      view = new EarthRenderer(host.current, {
        label: label.current, dayMap,
        onContextChange: setContextLost,
        isPlaying: () => playback.getSnapshot().playing,
      });
    } catch {
      setUnavailable(true);
      return;
    }
    renderer.current = view;
    const { result, viewOptions } = useSimulationStore.getState();
    view.setScale(viewOptions.earthScale);
    view.setFollow(viewOptions.follow);
    view.setResult(result, playback.time);
    const unsubscribeStore = useSimulationStore.subscribe((state, previous) => {
      if (state.result !== previous.result) view.setResult(state.result, playback.time);
      if (state.viewOptions.earthScale !== previous.viewOptions.earthScale) view.setScale(state.viewOptions.earthScale);
      if (state.viewOptions.follow !== previous.viewOptions.follow) view.setFollow(state.viewOptions.follow);
    });
    const unsubscribeFrame = playback.subscribeFrame(view.update);
    return () => {
      unsubscribeStore();
      unsubscribeFrame();
      view.dispose();
      renderer.current = null;
    };
  }, []);

  return (
    <>
      <PanelHeader title="Earth view" subtitle="Position & trajectory" tone="accent" icon={<GlobeIcon size={15} />}
        maximized={maximized} onToggleMaximize={onToggleMaximize}
        actions={
          <div className="earth-controls" role="group" aria-label="Earth view controls">
            <button type="button" aria-pressed={exaggerated} onClick={() => setScale('exaggerated')} disabled={disabled}
              title="Exaggerate altitude above the surface by 12">EXAG ×12</button>
            <button type="button" aria-pressed={!exaggerated} onClick={() => setScale('true')} disabled={disabled}
              title="Show true altitude above the surface">True</button>
            <button type="button" aria-pressed={follow} onClick={() => setFollow(!follow)} disabled={disabled || !hasResult}
              title="Keep the camera centered on the capsule">Follow</button>
            <button type="button" onClick={resetView} disabled={disabled} title="Fit the trajectory">Reset view</button>
          </div>
        }
      />
      <div className="panel-body">
        <div className="viewport viewport--earth">
          <div className="viewport-stage earth-stage">
            <div className="stage-grid stage-grid--stars" aria-hidden="true" />
            <div ref={host} className="earth-canvas" role="group" tabIndex={disabled ? -1 : 0}
              aria-label="Earth camera. Use arrow keys to orbit and plus or minus to zoom."
              title="Drag or use arrow keys to orbit; scroll or use +/− to zoom." />
            <EarthReadouts />
            <div ref={label} className="hud-chip earth-marker-label" aria-hidden="true" hidden />
            {unavailable && <div className="earth-status" role="status">3D Earth view requires WebGL 2.</div>}
            {contextLost && <div className="earth-status" role="status">Waiting for the graphics context to recover…</div>}
            {hasResult && (
              <div className="earth-instruments">
                <div className="earth-legend">
                  <span><i className="earth-line earth-line--flown" />Travelled</span>
                  <span><i className="earth-line earth-line--remaining" />Remaining</span>
                  {exaggerated && <button type="button" className="earth-interface" disabled={disabled}
                    aria-pressed={interfaceVisible} onClick={() => {
                      setInterfaceVisible(!interfaceVisible);
                      renderer.current?.setInterface(!interfaceVisible);
                    }}><i className="earth-line earth-line--interface" />120 km interface</button>}
                </div>
                <span className="hud-chip hud-chip--dim">Marker not to scale</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
