import { describe, expect, it } from 'vitest';
import { atmosphere, geopotentialAltitude } from '../src/physics/atmosphere';
import { R0_US76 } from '../src/physics/constants';

describe('US76 atmosphere', () => {
  it('matches geometric-altitude checkpoints', () => {
    const reference = [
      [0, 288.15, 101325, 1.225],
      [11000, 216.77, 22699.94, 0.3648],
      [20000, 216.65, 5529.30, 0.08891],
      [32000, 228.49, 889.06, 0.013555],
      [47000, 269.68, 115.85, 0.0014965],
      [51000, 270.65, 70.46, 0.0009069],
      [71000, 216.85, 4.4795, 7.196e-5],
    ];
    for (const [z, t, p, rho] of reference) {
      const a = atmosphere(z);
      expect(a.temperature).toBeCloseTo(t, 1);
      expect(Math.abs(a.pressure / p - 1)).toBeLessThan(0.005);
      expect(Math.abs(a.density / rho - 1)).toBeLessThan(0.005);
      expect(a.soundSpeed).toBeGreaterThan(250);
      expect(a.viscosity).toBeGreaterThan(0);
    }
  });

  it('is continuous at every layer boundary including 86 km tail', () => {
    for (const h of [11000, 20000, 32000, 47000, 51000, 71000, 84852]) {
      const z = (R0_US76 * h) / (R0_US76 - h);
      expect(geopotentialAltitude(z)).toBeCloseTo(h, 7);
      const a = atmosphere(z - 1e-4);
      const b = atmosphere(z + 1e-4);
      expect(Math.abs(a.temperature - b.temperature)).toBeLessThan(0.01);
      expect(Math.abs(a.density / b.density - 1)).toBeLessThan(1e-5);
    }
    const a = atmosphere(86000);
    const b = atmosphere(86000 + 1e-4);
    expect(Math.abs(a.density / b.density - 1)).toBeLessThan(1e-6);
    expect(Math.abs(a.temperature - b.temperature)).toBeLessThan(0.01);
  });

  it('has decreasing density through 150 km and clamps beyond bounds', () => {
    let previous = Infinity;
    for (let z = 0; z <= 150000; z += 250) {
      const rho = atmosphere(z).density;
      expect(rho).toBeLessThan(previous);
      previous = rho;
    }
    expect(atmosphere(-500).density).toBe(atmosphere(0).density);
    expect(atmosphere(200000).density).toBe(atmosphere(150000).density);
  });
});
