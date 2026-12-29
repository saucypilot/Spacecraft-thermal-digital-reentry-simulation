import { useMemo, useSyncExternalStore } from 'react';
import type { SimulationResult } from '../physics/types';
import { playback } from '../state/playback';
import { useSimulationStore } from '../state/store';
import { usePlaybackTime } from '../state/usePlaybackTime';
import { PauseIcon, PlayIcon, RestartIcon } from './icons';
import '../styles/transport.css';

/** Mission elapsed time, rounded once so tenths carry into minutes correctly. */
export function formatMissionTime(seconds: number): string {
  const tenths = Math.round(Math.max(0, Number.isFinite(seconds) ? seconds : 0) * 10);
  const minutes = Math.floor(tenths / 600);
  const remainder = tenths % 600;
  return `${String(minutes).padStart(2, '0')}:${String(Math.floor(remainder / 10)).padStart(2, '0')}.${remainder % 10}`;
}

/** Both transport clusters control the same clock; no component-local playback state. */
export function PlaybackControls({ disabled, compact = false }: { disabled: boolean; compact?: boolean }) {
  const { playing, speed, time, duration } = useSyncExternalStore(playback.subscribe, playback.getSnapshot);
  const atEnd = duration > 0 && time >= duration;
  const playLabel = playing ? 'Pause' : atEnd ? 'Replay mission' : 'Play';

  return (
    <div className={compact ? 'transport' : 'timeline-controls'} role="group" aria-label="Playback controls">
      <button type="button" className="icon-btn" title="Restart mission" aria-label="Restart mission"
        disabled={disabled} onClick={() => playback.restart()}>
        <RestartIcon size={compact ? 16 : 17} />
      </button>
      <button type="button" className={`play-btn${compact ? '' : ' play-btn--lg'}`}
        title={`${playLabel} (Space)`} aria-label={playLabel} disabled={disabled}
        onClick={() => {
          if (!playing && atEnd) {
            playback.seek(0);
            playback.setPlaying(true);
          } else {
            playback.toggle();
          }
        }}>
        {playing ? <PauseIcon size={compact ? 15 : 18} /> : <PlayIcon size={compact ? 15 : 18} />}
      </button>
      <select className="select select--speed" value={speed} disabled={disabled}
        aria-label="Playback speed" title="Playback speed (1× = full flight in 60 s)"
        onChange={(event) => playback.setSpeed(Number(event.currentTarget.value))}>
        {[0.25, 0.5, 1, 2, 4].map((value) => <option key={value} value={value}>{value}×</option>)}
      </select>
    </div>
  );
}

function heatPulsePath(result: SimulationResult | null): string {
  if (!result || result.meta.duration <= 0) return '';
  const { t, qTotalStag } = result.scalars;
  const count = Math.min(t.length, 300);
  const peak = Math.max(1, result.peaks.qTotal);
  let path = 'M 0 40';
  for (let point = 0; point < count; point++) {
    const index = Math.round(point * (t.length - 1) / Math.max(1, count - 1));
    const x = t[index] / result.meta.duration * 1000;
    const y = 40 - Math.log1p(9 * Math.max(0, qTotalStag[index]) / peak) / Math.log(10) * 36;
    path += ` L ${x.toFixed(2)} ${y.toFixed(2)}`;
  }
  return `${path} L 1000 40 Z`;
}

export function Timeline() {
  const result = useSimulationStore((state) => state.result);
  const loading = useSimulationStore((state) => state.loading);
  const error = useSimulationStore((state) => state.error);
  const time = usePlaybackTime();
  const { duration, playing } = useSyncExternalStore(playback.subscribe, playback.getSnapshot);
  const disabled = !result || loading || duration <= 0;
  const currentTime = Math.min(Math.max(0, time), duration);
  const heatPath = useMemo(() => heatPulsePath(result), [result]);
  const pause = () => playback.setPlaying(false);
  const status = loading ? 'Computing trajectory…' : error && !result ? 'Trajectory unavailable' : !result
    ? 'Waiting for trajectory' : playing ? 'Playing' : currentTime >= duration ? 'Mission complete' : 'Paused';

  return (
    <footer className="timeline mission-timeline" aria-label="Mission timeline" aria-busy={loading}>
      <PlaybackControls disabled={disabled} />
      <div className="timeline-track">
        <div className="mission-event-track" aria-label="Mission events">
          {result?.events.map((event, index) => {
            const position = duration > 0 ? Math.max(0, Math.min(100, event.t / duration * 100)) : 0;
            const labelled = ['entry-interface', 'peak-heating', 'drogue-deploy'].includes(event.type);
            return (
              <button key={`${event.type}-${index}`} type="button"
                className={`mission-event mission-event--${event.severity}${labelled ? ' mission-event--labelled' : ''}${position > 90 ? ' mission-event--end' : ''}`}
                style={{ left: `${position}%` }} disabled={disabled}
                title={`${event.label} · T+ ${formatMissionTime(event.t)}`}
                aria-label={`Seek to ${event.label}, T+ ${formatMissionTime(event.t)}`}
                onClick={() => { pause(); playback.seek(event.t); }}>
                <i className={`marker-dot marker-dot--${event.severity}`} aria-hidden="true" />
                <span className="mission-event-label">{event.label}</span>
              </button>
            );
          })}
        </div>
        <div className="mission-scrubber">
          <svg className="mission-heat-pulse" viewBox="0 0 1000 40" preserveAspectRatio="none" aria-hidden="true">
            <path d={heatPath} />
          </svg>
          <input type="range" className="mission-time-range" aria-label="Mission time"
            aria-valuetext={`T+ ${formatMissionTime(currentTime)} of ${formatMissionTime(duration)}`}
            min={0} max={duration || 1} step="any" value={currentTime} disabled={disabled}
            onPointerDown={pause}
            onKeyDown={(event) => {
              if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) {
                pause();
                event.stopPropagation();
              }
            }}
            onChange={(event) => { pause(); playback.seek(Number(event.currentTarget.value)); }} />
        </div>
        <div className="timeline-foot">
          <span>Heat pulse</span>
          <span className="timeline-hint">{disabled ? 'Load a trajectory to scrub' : 'Scrubbing pauses · Space to play'}</span>
        </div>
      </div>
      <div className="timeline-readout">
        <span className="timeline-time">T+ {formatMissionTime(currentTime)}</span>
        <span className="timeline-total">/ {formatMissionTime(duration)}</span>
        <span className={`mission-playback-status${playing && !disabled ? ' is-playing' : ''}`} role="status">{status}</span>
      </div>
    </footer>
  );
}
