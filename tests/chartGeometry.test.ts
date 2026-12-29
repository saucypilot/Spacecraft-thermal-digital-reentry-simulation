import { describe, expect, it } from 'vitest';
import { backfaceStatus, extremaIndices, marginStatus, thicknessScale } from '../src/ui/chartGeometry';

describe('telemetry chart geometry', () => {
  it('caps large histories at 300 ordered points while preserving endpoints and narrow extrema in every series', () => {
    const a = new Float64Array(7501);
    const b = new Float64Array(7501);
    a[381] = 900;
    a[4201] = -300;
    b[2171] = 800;
    b[7148] = -800;
    const indices = extremaIndices([a, b]);
    expect(indices.length).toBeLessThanOrEqual(300);
    expect(indices).toEqual([...new Set(indices)].sort((x, y) => x - y));
    for (const index of [0, 381, 4201, 2171, 7148, 7500]) expect(indices).toContain(index);
  });
  it('handles empty, singleton and short histories without interpolation or duplication', () => {
    expect(extremaIndices([])).toEqual([]);
    expect(extremaIndices([new Float64Array([2])])).toEqual([0]);
    expect(extremaIndices([new Float64Array([1, 3, 2])])).toEqual([0, 1, 2]);
  });
  it('uses physical layer coordinates and reserves a minimum visual thickness', () => {
    const x = thicknessScale([0.03, 0.001, 0.012], 312);
    expect(x(0)).toBe(0);
    expect(x(0.043)).toBeCloseTo(312);
    expect(x(0.031) - x(0.03)).toBeGreaterThanOrEqual(4);
    expect(x(0.015)).toBeCloseTo(x(0.03) / 2);
    expect(x(-1)).toBe(0);
    expect(x(1)).toBe(312);
  });
  it('classifies the exact warning and breach boundaries, including 25% remaining', () => {
    expect([449.9, 450, 499.9, 500].map(t => backfaceStatus(t, 450, 500))).toEqual(['ok', 'warn', 'warn', 'breach']);
    expect([0.251, 0.25, 0.001, 0, -0.1].map(r => marginStatus(r, 0.25))).toEqual(['ok', 'warn', 'warn', 'breach', 'breach']);
  });
});
