import { useId, useMemo } from 'react';
import { sampleTps } from '../physics/sample';
import type { ScalarSample, SimulationResult } from '../physics/types';
import { fraction, thicknessScale } from './chartGeometry';

export function TPSProfile({ result, time, sample }: { result: SimulationResult; time: number; sample: ScalarSample }) {
  const id = useId().replace(/:/g, '');
  const { temp, char } = useMemo(() => ({
    temp: new Float32Array(result.meta.nodes),
    char: new Float32Array(result.meta.nodes),
  }), [result]);
  const geometry = useMemo(() => {
    const tps = result.scenario.tps;
    const thicknesses = [tps.ablatorThickness, tps.insulationThickness, tps.structureThickness];
    const scale = thicknessScale(thicknesses, 312);
    const x = (depth: number) => 30 + scale(depth);
    return { x, boundaries: [0, thicknesses[0], thicknesses[0] + thicknesses[1], thicknesses.reduce((a, b) => a + b, 0)] };
  }, [result]);
  sampleTps(result, time, temp, char);
  const { x, boundaries } = geometry;
  const recession = Math.min(boundaries[1], Math.max(0, sample.recession));
  const y = (temperature: number) => 131 - fraction(temperature / 3500) * 66;
  const points = [`${x(recession)},${y(sample.surfaceTemp)}`];
  for (let i = 0; i < temp.length; i++) {
    if (result.tps.position[i] > recession) points.push(`${x(result.tps.position[i])},${y(temp[i])}`);
  }
  return <section className="card telemetry-tps">
    <div className="card__head"><span className="card__title">TPS cross-section</span><span className="card__meta">reference depth · mm</span></div>
    <svg viewBox="0 0 360 165" role="img" aria-label={`TPS profile, surface ${sample.surfaceTemp.toFixed(0)} kelvin, recession ${(recession * 1000).toFixed(2)} millimetres, back-face ${sample.backfaceTemp.toFixed(0)} kelvin`}>
      <defs>
        <pattern id={`${id}-removed`} patternUnits="userSpaceOnUse" width="5" height="5" patternTransform="rotate(45)">
          <path d="M0 0V5" stroke="#93a4bb" strokeWidth="1" />
        </pattern>
        <clipPath id={`${id}-ablator`}><rect x={x(recession)} y="26" width={Math.max(0, x(boundaries[1]) - x(recession))} height="23" /></clipPath>
      </defs>
      {['Ablator', 'Insulation', 'Structure'].map((label, i) => <g key={label}>
        <rect x={x(boundaries[i])} y="26" width={x(boundaries[i + 1]) - x(boundaries[i])} height="23" fill={['#99876a', '#c5c6b4', '#59687d'][i]} />
        <text x={(x(boundaries[i]) + x(boundaries[i + 1])) / 2} y="18" textAnchor="middle">{label}</text>
      </g>)}
      <g clipPath={`url(#${id}-ablator)`}>
        {Array.from(char, (value, i) => {
          if (i >= result.meta.nLayers[0]) return null;
          const pos = result.tps.position;
          const left = i === 0 ? 0 : (pos[i - 1] + pos[i]) / 2;
          const right = i + 1 === result.meta.nLayers[0] ? boundaries[1] : (pos[i] + pos[i + 1]) / 2;
          return <rect key={i} x={x(left)} y="26" width={Math.max(0, x(right) - x(left))} height="23" fill="#16151a" opacity={fraction(value)} />;
        })}
      </g>
      <rect x={x(0)} y="26" width={x(recession) - x(0)} height="23" fill="#070b12" />
      <rect x={x(0)} y="26" width={x(recession) - x(0)} height="23" fill={`url(#${id}-removed)`} />
      <line x1={x(recession)} x2={x(recession)} y1="23" y2="52" stroke="#ffd166" strokeWidth="2" />
      <line x1={x(Math.max(recession, sample.charDepth))} x2={x(Math.max(recession, sample.charDepth))} y1="26" y2="49" stroke="#ff7b1c" strokeDasharray="2 2">
        <title>Char front · {(sample.charDepth * 1000).toFixed(2)} mm from pristine surface</title>
      </line>
      <text x="30" y="60">0</text><text x="342" y="60" textAnchor="end">{(boundaries[3] * 1000).toFixed(1)} mm</text>
      {[0, 3500].map(k => <g key={k}>
        <line className="telemetry-grid" x1="30" x2="342" y1={y(k)} y2={y(k)} />
        <text x="26" y={y(k) + 3} textAnchor="end">{k}</text>
      </g>)}
      <line x1="30" x2="342" y1={y(result.limits.backfaceLimitK)} y2={y(result.limits.backfaceLimitK)} stroke="#ff4d5e" strokeDasharray="3 3" />
      <text x="342" y={y(result.limits.backfaceLimitK) - 4} textAnchor="end">{result.limits.backfaceLimitK} K back-face limit</text>
      <polyline points={points.join(' ')} fill="none" stroke="#ffd166" strokeWidth="1.5" />
      <text x="30" y="148">Surface {sample.surfaceTemp.toFixed(0)} K</text>
      <text x="342" y="148" textAnchor="end">Back-face {sample.backfaceTemp.toFixed(0)} K</text>
      <text x="30" y="161">Recession {(recession * 1000).toFixed(2)} mm · char {(sample.charDepth * 1000).toFixed(2)} mm</text>
    </svg>
    <p className="telemetry-note">Hatched: removed · dark: char · gold: temperature (K). Thin layers ≥4 px.</p>
  </section>;
}
