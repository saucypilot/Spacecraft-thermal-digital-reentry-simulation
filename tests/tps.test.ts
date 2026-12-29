import { describe, expect, it } from 'vitest';
import { MATERIALS } from '../src/physics/constants';
import { TpsModel, solveTridiagonal } from '../src/physics/tps';

function model() {
  return new TpsModel({
    material: 'avcoat',
    ablatorThickness: 0.03,
    insulationThickness: 0.01,
    structureThickness: 0.012,
  });
}

describe('implicit TPS', () => {
  it('solves a tridiagonal system', () => {
    const x = solveTridiagonal(
      Float64Array.from([0, -1, -1]),
      Float64Array.from([2, 2, 2]),
      Float64Array.from([-1, -1, 0]),
      Float64Array.from([1, 0, 1]),
      new Float64Array(3),
    );
    for (const v of x) expect(v).toBeCloseTo(1, 12);
  });

  it('clamps temperature, ablates monotonically, and keeps back-face cool', () => {
    const tps = model();
    let lastRec = 0;
    for (let i = 0; i < 120; i++) {
      const s = tps.step(1, 2.2e6);
      expect(s.surfaceTemp).toBeLessThanOrEqual(MATERIALS.avcoat.tAblate + 1e-6);
      expect(s.recession).toBeGreaterThanOrEqual(lastRec);
      expect(s.remainingAblator).toBeGreaterThanOrEqual(0);
      expect(s.charDepth).toBeLessThanOrEqual(s.recession);
      expect(s.backfaceTemp).toBeLessThanOrEqual(s.surfaceTemp);
      lastRec = s.recession;
    }
    expect(tps.recession).toBeGreaterThan(0);
    const before = tps.surfaceTemp;
    for (let i = 0; i < 30; i++) tps.step(1, 0);
    expect(tps.surfaceTemp).toBeLessThan(before);
    expect(tps.position.length).toBe(37);
    expect(tps.charFraction().every((v) => v >= 0 && v <= 1)).toBe(true);
  });

  it('remains finite at high flux and caps recession at thickness', () => {
    const tps = model();
    for (let i = 0; i < 20; i++) tps.step(1, 60e6);
    expect(tps.recession).toBeCloseTo(tps.dA, 8);
    expect(tps.remainingAblator).toBe(0);
    expect(tps.temp.every(Number.isFinite)).toBe(true);
  });
});
