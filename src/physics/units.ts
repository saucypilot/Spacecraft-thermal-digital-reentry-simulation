/** Unit conversion, formatting and small numeric helpers. */

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Hermite smoothstep on [edge0, edge1] (handles edge0 > edge1 safely via clamp). */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function toKm(meters: number): number {
  return meters / 1000;
}

export function toMm(meters: number): number {
  return meters * 1000;
}

export function toKmS(metersPerSec: number): number {
  return metersPerSec / 1000;
}

/** W/m^2 -> W/cm^2 (1 W/cm^2 = 10^4 W/m^2). */
export function qToWcm2(qWm2: number): number {
  return qWm2 * 1e-4;
}

/** J/m^2 -> MJ/m^2. */
export function mjPerM2(jPerM2: number): number {
  return jPerM2 * 1e-6;
}

/** Compact fixed-decimal formatter for readouts. */
export function fmt(value: number, digits = 2): string {
  if (!Number.isFinite(value)) return '—';
  return value.toFixed(digits);
}

/** Format seconds as mm:ss.s (e.g. 222.5 -> "03:42.5"). */
export function fmtMissionTime(seconds: number, decimals = 1): string {
  const s = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  const fixed = rem.toFixed(decimals);
  // Handle carry when toFixed rounds 59.96 -> 60.0
  const carry = Number(fixed) >= 60 ? 1 : 0;
  const mm = String(mins + carry).padStart(2, '0');
  const ss = carry ? (0).toFixed(decimals) : fixed;
  return `${mm}:${decimals > 0 ? ss.padStart(3 + decimals, '0') : ss.padStart(2, '0')}`;
}
