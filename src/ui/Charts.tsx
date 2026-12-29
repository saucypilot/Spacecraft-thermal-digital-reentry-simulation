import { memo, useMemo, useState, type PointerEvent } from 'react';
import { createScalarSample, sampleScalars } from '../physics/sample';
import type { SimulationResult } from '../physics/types';
import { extremaIndices, fraction, missionTime } from './chartGeometry';

const W = 360;
const H = 128;
const L = 38;
const R = 348;
const TOP = 10;
const BOTTOM = 103;
const COLORS = ['#ffd166', '#ff7b1c', '#b07dff'];
const LABELS = ['Total', 'Convective', 'Radiative'];
const pointString = (points: { x: number; y: number }[]) =>
  points.map(p => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');

interface ChartProps {
  result: SimulationResult;
  time: number;
  onSeek: (time: number) => void;
}

/** Static histories are memoized by result; playback only moves cursors and markers. */
export const HeatFluxChart = memo(function HeatFluxChart({ result, time, onSeek }: ChartProps) {
  const [hover, setHover] = useState<number | null>(null);
  const geometry = useMemo(() => {
    const s = result.scalars;
    const series = [s.qTotalStag, s.qConvStag, s.qRadStag];
    const max = Math.max(0.1, result.peaks.qTotal / 1e6) * 1.08;
    const x = (t: number) => L + fraction(t / (result.meta.duration || 1)) * (R - L);
    const y = (q: number) => BOTTOM - q / 1e6 / max * (BOTTOM - TOP);
    return { x, y, max, lines: series.map(values => {
      const indices = extremaIndices([values]);
      let peak = 0;
      for (let i = 1; i < values.length; i++) if (values[i] > values[peak]) peak = i;
      return {
        points: pointString(indices.map(i => ({ x: x(s.t[i]), y: y(values[i]) }))),
        peak: { x: x(s.t[peak]), y: y(values[peak]) },
      };
    }) };
  }, [result]);
  const current = sampleScalars(result, time, createScalarSample());
  const selected = sampleScalars(result, hover ?? time, createScalarSample());
  const move = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setHover(fraction(((event.clientX - rect.left) / rect.width * W - L) / (R - L)) * result.meta.duration);
  };
  return <div className="telemetry-chart">
    <svg viewBox={`0 0 ${W} ${H}`} aria-label="Heat flux history in megawatts per square metre" role="group"
      onPointerMove={move} onPointerLeave={() => setHover(null)}>
      {[0, 0.5, 1].map(f => <g key={f}>
        <line className="telemetry-grid" x1={L} x2={R} y1={BOTTOM - f * (BOTTOM - TOP)} y2={BOTTOM - f * (BOTTOM - TOP)} />
        <text x={L - 5} y={BOTTOM - f * (BOTTOM - TOP) + 3} textAnchor="end">{(geometry.max * f).toFixed(1)}</text>
      </g>)}
      {geometry.lines.map((line, i) => <g key={LABELS[i]} stroke={COLORS[i]}>
        <polyline fill="none" strokeWidth="1.5" points={line.points} />
        <circle cx={line.peak.x} cy={line.peak.y} r="2.4" fill={COLORS[i]}><title>{LABELS[i]} peak</title></circle>
      </g>)}
      {result.events.map((event, i) => <g key={`${event.type}-${i}`} className={`telemetry-event-tick telemetry-event-tick--${event.severity}`}
        role="button" tabIndex={0} aria-label={`Jump to ${event.label} at ${missionTime(event.t)}`}
        onClick={() => onSeek(event.t)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSeek(event.t); } }}>
        <title>{event.label} · T+{missionTime(event.t)}</title>
        <line x1={geometry.x(event.t)} x2={geometry.x(event.t)} y1={BOTTOM - 6} y2={BOTTOM + 5} />
        <rect x={geometry.x(event.t) - 4} y={BOTTOM - 8} width="8" height="16" fill="transparent" stroke="none" />
      </g>)}
      <line className="telemetry-cursor" x1={geometry.x(time)} x2={geometry.x(time)} y1={TOP} y2={BOTTOM} />
      {[current.qTotalStag, current.qConvStag, current.qRadStag].map((q, i) =>
        <circle key={i} cx={geometry.x(time)} cy={geometry.y(q)} r="2.5" fill={COLORS[i]} />)}
      {hover !== null && <line className="telemetry-hover" x1={geometry.x(hover)} x2={geometry.x(hover)} y1={TOP} y2={BOTTOM} />}
      <text x={L} y="121">0 s</text><text x={R} y="121" textAnchor="end">{result.meta.duration.toFixed(0)} s</text>
    </svg>
    <div className="telemetry-chart-readout">T+{missionTime(selected.t)} · MW/m²
      {[selected.qTotalStag, selected.qConvStag, selected.qRadStag].map((q, i) =>
        <span key={i} style={{ color: COLORS[i] }}>{LABELS[i]} {(q / 1e6).toFixed(3)}</span>)}
    </div>
    <p className="telemetry-note" title="Radiative heating uses an empirical calibrated power law, not radiation transport or CFD.">Stagnation-point correlations · radiative estimate ⓘ</p>
  </div>;
});

export const EntryProfileChart = memo(function EntryProfileChart({ result, time, onSeek }: ChartProps) {
  const [hover, setHover] = useState<number | null>(null);
  const geometry = useMemo(() => {
    const s = result.scalars;
    let maxAlt = 1;
    let maxVelocity = 1;
    for (let i = 0; i < s.t.length; i++) {
      maxAlt = Math.max(maxAlt, s.altitude[i] / 1000);
      maxVelocity = Math.max(maxVelocity, s.velocity[i] / 1000);
    }
    const x = (v: number) => L + v / 1000 / maxVelocity * (R - L);
    const y = (alt: number) => BOTTOM - alt / 1000 / maxAlt * (BOTTOM - TOP);
    const events = result.events.map(event => {
      const sample = sampleScalars(result, event.t, createScalarSample());
      return { event, x: x(sample.velocity), y: y(sample.altitude) };
    });
    // Reserve space for exact event samples plus one interpolated playback point.
    // Event markers then lie on the corridor, even between output samples.
    const points = [
      ...extremaIndices([s.altitude, s.velocity], Math.max(2, 299 - events.length))
        .map(i => ({ x: x(s.velocity[i]), y: y(s.altitude[i]), t: s.t[i] })),
      ...events.map(({ event, x, y }) => ({ x, y, t: event.t })),
    ].sort((a, b) => a.t - b.t);
    return { x, y, maxAlt, maxVelocity, points, events, path: pointString(points) };
  }, [result]);
  const current = sampleScalars(result, time, createScalarSample());
  const selected = sampleScalars(result, hover ?? time, createScalarSample());
  const travelled = pointString([...geometry.points.filter(p => p.t < time), { x: geometry.x(current.velocity), y: geometry.y(current.altitude) }]);
  const move = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width * W;
    const y = (event.clientY - rect.top) / rect.height * H;
    let nearest = geometry.points[0];
    for (const p of geometry.points) if (Math.hypot(p.x - x, p.y - y) < Math.hypot(nearest.x - x, nearest.y - y)) nearest = p;
    setHover(nearest.t);
  };
  return <div className="telemetry-chart">
    <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label="Entry corridor: altitude in kilometres versus velocity in kilometres per second"
      onPointerMove={move} onPointerLeave={() => setHover(null)}>
      {[0, 0.5, 1].map(f => <g key={f}>
        <line className="telemetry-grid" x1={L} x2={R} y1={BOTTOM - f * (BOTTOM - TOP)} y2={BOTTOM - f * (BOTTOM - TOP)} />
        <text x={L - 5} y={BOTTOM - f * (BOTTOM - TOP) + 3} textAnchor="end">{(f * geometry.maxAlt).toFixed(0)}</text>
      </g>)}
      <polyline points={geometry.path} fill="none" stroke="#54d6ff" strokeWidth="1.5" />
      <polyline points={travelled} fill="none" stroke="#24344b" strokeWidth="2" />
      {geometry.events.map(({ event, x, y }, i) => <g key={`${event.type}-${i}`}
        className={`telemetry-event-tick telemetry-event-tick--${event.severity}`} role="button" tabIndex={0}
        aria-label={`Jump to ${event.label} at ${missionTime(event.t)}`}
        onClick={() => onSeek(event.t)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSeek(event.t); } }}>
        <title>{event.label} · T+{missionTime(event.t)}</title>
        <path d={`M${x - 2} ${y - 3}L${x + 2} ${y + 3}`} />
        <rect x={x - 4} y={y - 4} width="8" height="8" fill="transparent" stroke="none" />
      </g>)}
      <circle cx={geometry.x(current.velocity)} cy={geometry.y(current.altitude)} r="3.5" fill="#ffd166" />
      {hover !== null && <circle cx={geometry.x(selected.velocity)} cy={geometry.y(selected.altitude)} r="4" fill="none" stroke="#e8eef7" />}
      <text x={L} y="121">0 km/s</text><text x={R} y="121" textAnchor="end">{geometry.maxVelocity.toFixed(1)} km/s</text>
      <text x={L + 4} y="18">km</text>
    </svg>
    <div className="telemetry-chart-readout">T+{missionTime(selected.t)} · {(selected.altitude / 1000).toFixed(1)} km · {(selected.velocity / 1000).toFixed(2)} km/s</div>
    <p className="telemetry-note">Dim: flown · cyan: remaining · gold: current</p>
  </div>;
});
