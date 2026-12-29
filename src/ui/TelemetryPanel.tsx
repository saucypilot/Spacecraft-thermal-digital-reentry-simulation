import { useMemo } from 'react';
import { createScalarSample, sampleScalars } from '../physics/sample';
import { useSimulationStore } from '../state/store';
import { playback } from '../state/playback';
import { usePlaybackTime } from '../state/usePlaybackTime';
import { AlertBadge } from './AlertBadge';
import { EntryProfileChart, HeatFluxChart } from './Charts';
import { TPSProfile } from './TPSProfile';
import { backfaceStatus, fraction, marginStatus, missionTime, type LimitStatus } from './chartGeometry';
import '../styles/telemetry.css';

function LimitRow({ label, value, progress, status }: { label: string; value: string; progress: number; status: LimitStatus | 'info' }) {
  return <div className={`telemetry-limit telemetry-tone--${status}`}>
    <div className="telemetry-limit__heading"><span>{label}</span><strong>{value}</strong><AlertBadge status={status} /></div>
    <div className="telemetry-meter" aria-hidden="true"><span style={{ width: `${fraction(progress) * 100}%` }} /></div>
  </div>;
}

/** Playback telemetry uses the result's SI samples and fixed engineering thresholds. */
export function TelemetryPanel() {
  const result = useSimulationStore(state => state.result);
  const loading = useSimulationStore(state => state.loading);
  const error = useSimulationStore(state => state.error);
  const time = usePlaybackTime();
  const buffer = useMemo(createScalarSample, [result]);
  const events = useMemo(() => result ? [...result.events].sort((a, b) => a.t - b.t) : [], [result]);
  const seek = (t: number) => { playback.setPlaying(false); playback.seek(t); };
  if (!result) return <div className="telemetry">
    <div className="telemetry-status" role={error ? 'alert' : 'status'}>
      {error || (loading ? 'Computing trajectory…' : 'No trajectory loaded — run a simulation to view telemetry.')}
    </div>
  </div>;
  const s = sampleScalars(result, time, buffer);
  const remaining = s.remainingAblator / result.scenario.tps.ablatorThickness;
  const backStatus = backfaceStatus(s.backfaceTemp, result.limits.backfaceWarnK, result.limits.backfaceLimitK);
  const shieldStatus = marginStatus(remaining, result.limits.marginWarnFrac);
  const primary = [
    { label: 'Altitude', value: s.altitude / 1000, unit: 'km', digits: 1, progress: s.altitude / result.scenario.entry.altitude },
    { label: 'Velocity', value: s.velocity / 1000, unit: 'km/s', digits: 2, progress: s.velocity / result.scenario.entry.velocity },
    { label: 'Mach', value: s.mach, unit: '', digits: 1, progress: s.mach / 40 },
    { label: 'Dynamic pressure', value: s.dynamicPressure / 1000, unit: 'kPa', digits: 2, progress: s.dynamicPressure / (result.peaks.qDynamic || 1) },
    { label: 'Stagnation heat flux', value: s.qTotalStag / 1e6, unit: 'MW/m²', digits: 3, progress: (Math.log10(Math.max(0.01, s.qTotalStag / 1e6)) + 2) / 3 },
    { label: 'Integrated heat load', value: s.heatLoadStag / 1e6, unit: 'MJ/m²', digits: 1, progress: s.heatLoadStag / (result.peaks.heatLoad || 1) },
  ];
  const secondary = [
    { label: 'Surface temperature', value: s.surfaceTemp.toFixed(0), unit: 'K', status: 'info' },
    { label: 'Back-face temperature', value: s.backfaceTemp.toFixed(0), unit: 'K', status: backStatus },
    { label: 'Recession', value: (s.recession * 1000).toFixed(2), unit: 'mm', status: shieldStatus },
    { label: 'Remaining ablator', value: `${(s.remainingAblator * 1000).toFixed(1)} (${(fraction(remaining) * 100).toFixed(0)}%)`, unit: 'mm', status: shieldStatus },
    { label: 'Mass loss', value: s.massLoss.toFixed(2), unit: 'kg', status: 'info' },
    { label: 'Load factor', value: s.totalG.toFixed(2), unit: 'g', status: 'info' },
  ];
  return <div className="telemetry" aria-busy={loading}>
    <div className="telemetry-status">T+{missionTime(s.t)} · {result.scenario.name}</div>
    <div className="tiles" aria-label="Primary telemetry">
      {primary.map(tile => <div className="tile" key={tile.label}>
        <div className="tile__label">{tile.label}</div>
        <div className="tile__row"><span className="tile__value">{tile.value.toFixed(tile.digits)}</span><span className="tile__unit">{tile.unit}</span></div>
        <div className="tile__bar" aria-hidden="true"><span style={{ width: `${fraction(tile.progress) * 100}%` }} /></div>
      </div>)}
    </div>
    <div className="secondary" aria-label="Thermal state">
      {secondary.map(tile => <div className={`secondary__item telemetry-tone--${tile.status}`} key={tile.label}>
        <span className="secondary__label" title={tile.label}>{tile.label}</span>
        <span className="secondary__value">{tile.value} <em>{tile.unit}</em></span>
      </div>)}
    </div>
    <section className="card">
      <div className="card__head"><span className="card__title">Heat flux history</span><span className="card__meta">MW/m²</span></div>
      <HeatFluxChart result={result} time={time} onSeek={seek} />
    </section>
    <TPSProfile result={result} time={time} sample={s} />
    <section className="card">
      <div className="card__head"><span className="card__title">Entry profile</span><span className="card__meta">altitude vs velocity</span></div>
      <EntryProfileChart result={result} time={time} onSeek={seek} />
    </section>
    <section className="card">
      <div className="card__head"><span className="card__title">Limits &amp; events</span><span className="card__meta">{events.length} events</span></div>
      <div className="telemetry-limits">
        <LimitRow label="BACK-FACE" value={`${s.backfaceTemp.toFixed(0)} / ${result.limits.backfaceLimitK} K`} progress={s.backfaceTemp / result.limits.backfaceLimitK} status={backStatus} />
        <LimitRow label="ABLATOR" value={`${(s.remainingAblator * 1000).toFixed(1)} / ${(result.scenario.tps.ablatorThickness * 1000).toFixed(1)} mm`} progress={remaining} status={shieldStatus} />
        <LimitRow label="MAX LOAD" value={`${result.peaks.g.toFixed(2)} g`} progress={s.totalG / (result.peaks.g || 1)} status="info" />
      </div>
      <p className="telemetry-note">Back-face: warn ≥{result.limits.backfaceWarnK} K, breach ≥{result.limits.backfaceLimitK} K. Ablator: warn ≤{result.limits.marginWarnFrac * 100}%, breach ≤0%. Load informational.</p>
      <ol className="telemetry-events" aria-label="Mission events — select to pause and seek">
        {events.map((event, i) => <li key={`${event.type}-${i}`} className={event.t > s.t ? 'telemetry-event--future' : ''}>
          <button type="button" onClick={() => seek(event.t)} title={`Pause and seek to ${event.label}`}>
            <span className={`marker-dot marker-dot--${event.severity}`} aria-hidden="true" />
            <span className="telemetry-event__label">{event.label}<small>{event.severity}</small></span>
            <time>T+{missionTime(event.t)}</time>
          </button>
        </li>)}
      </ol>
    </section>
    <p className="telemetry-note">Reduced-order engineering estimates for visualization and education. Not flight-qualified thermal analysis.</p>
  </div>;
}
