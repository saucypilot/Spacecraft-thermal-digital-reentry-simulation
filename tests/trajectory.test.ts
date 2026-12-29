import { describe, expect, it } from 'vitest';
import { BUILTIN_PRESET_IDS, createPreset } from '../src/physics/presets';
import { integrateTrajectory, greatCirclePoint } from '../src/physics/trajectory';

describe('RK4 trajectory', () => {
  it.each(BUILTIN_PRESET_IDS)('%s terminates with finite samples', (id) => {
    const tr = integrateTrajectory(createPreset(id));
    expect(tr.termination).not.toBe('maxTime');
    expect(tr.samples.length).toBeGreaterThan(1000);
    expect(tr.samples.at(-1)!.altitude).toBeLessThan(12000);
    for (const s of tr.samples) {
      expect(Object.values(s).every((v) => Number.isFinite(v))).toBe(true);
    }
  });

  it('great-circle east heading advances longitude', () => {
    const p = greatCirclePoint(0, 0, 90, 0.1);
    expect(p.latitudeDeg).toBeCloseTo(0, 8);
    expect(p.longitudeDeg).toBeCloseTo(0.1 * 180 / Math.PI, 8);
  });
});
