import type { ScalarKey, ScalarSample, SimulationResult } from './types';
import { clamp } from './units';

const SCALAR_KEYS: readonly ScalarKey[] = [
  't',
  'altitude',
  'radius',
  'downrange',
  'velocity',
  'mach',
  'gamma',
  'bank',
  'dynamicPressure',
  'dragAccel',
  'totalG',
  'qConvStag',
  'qRadStag',
  'qTotalStag',
  'heatLoadStag',
  'surfaceTemp',
  'backfaceTemp',
  'recession',
  'charDepth',
  'remainingAblator',
  'massLoss',
  'shockStandoff',
  'density',
  'qLocalMax',
];

export function createScalarSample(): ScalarSample {
  const out = {} as ScalarSample;
  for (const key of SCALAR_KEYS) out[key] = 0;
  return out;
}

/** Find largest index i such that times[i] <= t (clamped to [0, n-1]). */
function bracketIndex(times: ArrayLike<number>, t: number): { i0: number; i1: number; f: number } {
  const n = times.length;
  if (n === 0) return { i0: 0, i1: 0, f: 0 };
  if (n === 1 || t <= times[0]) return { i0: 0, i1: 0, f: 0 };
  if (t >= times[n - 1]) return { i0: n - 1, i1: n - 1, f: 0 };

  // Binary search for upper bound
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid;
  }
  const span = times[hi] - times[lo];
  const f = span > 0 ? clamp((t - times[lo]) / span, 0, 1) : 0;
  return { i0: lo, i1: hi, f };
}

/** Linearly interpolate all scalar series at mission time t (clamped to simulated range). Mutates and returns `out`. */
export function sampleScalars(result: SimulationResult, t: number, out: ScalarSample): ScalarSample {
  const s = result.scalars;
  if (s.t.length === 0) {
    for (const key of SCALAR_KEYS) out[key] = 0;
    return out;
  }
  const { i0, i1, f } = bracketIndex(s.t, t);
  if (i0 === i1 || f === 0) {
    for (const key of SCALAR_KEYS) out[key] = s[key][i0];
  } else {
    for (const key of SCALAR_KEYS) {
      const arr = s[key];
      out[key] = arr[i0] + (arr[i1] - arr[i0]) * f;
    }
  }
  return out;
}

/** Ablation is discrete: retain the last solver flag until the next scalar sample. */
export function sampleAblating(result: SimulationResult, t: number): boolean {
  return result.ablating[bracketIndex(result.scalars.t, t).i0] === 1;
}

type FloatArray = Float32Array | Float64Array;

function lerpArray(dst: FloatArray, a: ArrayLike<number>, b: ArrayLike<number>, f: number): void {
  const n = dst.length;
  if (f === 0 || a === b) {
    for (let i = 0; i < n; i++) dst[i] = a[i];
    return;
  }
  for (let i = 0; i < n; i++) dst[i] = a[i] + (b[i] - a[i]) * f;
}

/**
 * Linearly interpolate surface snapshots at mission time t.
 * Cell index = ix * result.meta.nPhi + iphi (length nTheta * nPhi).
 * Output arrays are filled in place; pass Float32Array(nTheta * nPhi) buffers for reuse.
 */
export function sampleSurface(
  result: SimulationResult,
  t: number,
  outFlux: FloatArray,
  outTemp: FloatArray,
  outRecession: FloatArray,
  outChar: FloatArray,
  outLoad: FloatArray,
): void {
  const surf = result.surface;
  const nSnaps = surf.t.length;
  if (nSnaps === 0) {
    outFlux.fill(0);
    outTemp.fill(0);
    outRecession.fill(0);
    outChar.fill(0);
    outLoad.fill(0);
    return;
  }
  const { i0, i1, f } = bracketIndex(surf.t, t);
  lerpArray(outFlux, surf.flux[i0], surf.flux[i1], f);
  lerpArray(outTemp, surf.temp[i0], surf.temp[i1], f);
  lerpArray(outRecession, surf.recession[i0], surf.recession[i1], f);
  lerpArray(outChar, surf.char[i0], surf.char[i1], f);
  lerpArray(outLoad, surf.load[i0], surf.load[i1], f);
}

/** Linearly interpolate TPS through-thickness profile at mission time t. Mutates outTemp and outChar. */
export function sampleTps(
  result: SimulationResult,
  t: number,
  outTemp: FloatArray,
  outChar: FloatArray,
): void {
  const tps = result.tps;
  const nSnaps = tps.t.length;
  if (nSnaps === 0) {
    outTemp.fill(0);
    outChar.fill(0);
    return;
  }
  const { i0, i1, f } = bracketIndex(tps.t, t);
  lerpArray(outTemp, tps.temp[i0], tps.temp[i1], f);
  lerpArray(outChar, tps.charFrac[i0], tps.charFrac[i1], f);
}
