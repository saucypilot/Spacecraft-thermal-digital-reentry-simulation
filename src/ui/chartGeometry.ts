/** Bucket extrema keep narrow heating spikes and endpoints without exceeding the SVG budget.
 * Each supplied series contributes its min/max in each bucket (in source-time order).
 */
export function extremaIndices(series: readonly ArrayLike<number>[], budget = 300): number[] {
  const n = series[0]?.length ?? 0;
  const cap = Math.max(2, Math.floor(budget));
  if (n <= cap) return Array.from({ length: n }, (_, i) => i);
  const buckets = Math.max(1, Math.floor((cap - 2) / (2 * series.length)));
  const indices = new Set([0, n - 1]);
  for (let b = 0; b < buckets; b++) {
    const start = 1 + Math.floor(b * (n - 2) / buckets);
    const end = 1 + Math.floor((b + 1) * (n - 2) / buckets);
    for (const values of series) {
      let min = start;
      let max = start;
      for (let i = start + 1; i < end; i++) {
        if (values[i] < values[min]) min = i;
        if (values[i] > values[max]) max = i;
      }
      indices.add(min);
      indices.add(max);
    }
  }
  return [...indices].sort((a, b) => a - b).slice(0, cap - 1).concat(n - 1)
    .filter((v, i, a) => i === 0 || v !== a[i - 1]);
}

export const fraction = (value: number) => Math.max(0, Math.min(1, value));
export type LimitStatus = 'ok' | 'warn' | 'breach';
export function backfaceStatus(temp: number, warn: number, limit: number): LimitStatus {
  return temp >= limit ? 'breach' : temp >= warn ? 'warn' : 'ok';
}
export function marginStatus(remaining: number, warn: number): LimitStatus {
  return remaining <= 0 ? 'breach' : remaining <= warn ? 'warn' : 'ok';
}

/** Piecewise physical-depth mapping: thin layers get a 4px minimum; node spacing is never assumed uniform. */
export function thicknessScale(thicknesses: readonly number[], width: number, minimum = 4) {
  const total = thicknesses.reduce((a, b) => a + b, 0);
  const spare = Math.max(0, width - minimum * thicknesses.length);
  const widths = thicknesses.map(d => minimum + spare * d / total);
  return (depth: number) => {
    let x = 0;
    let offset = 0;
    for (let i = 0; i < thicknesses.length; i++) {
      if (depth <= offset + thicknesses[i]) {
        return x + widths[i] * fraction((depth - offset) / thicknesses[i]);
      }
      x += widths[i];
      offset += thicknesses[i];
    }
    return width;
  };
}

export function missionTime(t: number): string {
  const seconds = Math.max(0, Math.floor(t));
  return `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;
}
