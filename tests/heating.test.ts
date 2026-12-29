import { describe, expect, it } from 'vitest';
import { atmosphere } from '../src/physics/atmosphere';
import { C_RAD, RAD_CAL } from '../src/physics/constants';
import {
  computeSurfaceFlux,
  createSurfaceGrid,
  radiativeStagnation,
  suttonGravesBase,
  stagnationHeating,
} from '../src/physics/heating';

describe('entry heating', () => {
  it('uses Sutton–Graves cubic speed and square-root density', () => {
    const q = suttonGravesBase(1e-4, 7000, 1);
    expect(q).toBeCloseTo(597334.5, 0);
    expect(suttonGravesBase(4e-4, 7000, 1)).toBeCloseTo(q * 2);
    expect(suttonGravesBase(1e-4, 14000, 1)).toBeCloseTo(q * 8);
  });

  it('calibrates radiative flux at reference and cuts low-speed radiation', () => {
    const { density, velocity, noseRadius, ratio } = RAD_CAL;
    const conv = suttonGravesBase(density, velocity, noseRadius);
    expect(radiativeStagnation(density, velocity, noseRadius)).toBeCloseTo(ratio * conv, 5);
    expect(C_RAD).toBeGreaterThan(9e-26);
    expect(radiativeStagnation(density, 2900, noseRadius)).toBe(0);
    const a = atmosphere(55000);
    const h = stagnationHeating(a.density, 8500, noseRadius, 1.95, a.viscosity);
    expect(h.qTotal).toBeCloseTo(h.qConv + h.qRad);
    expect(h.fTurb).toBeGreaterThanOrEqual(1);
    expect(h.fTurb).toBeLessThanOrEqual(1.6);
  });

  it('normalizes the zero-angle peak and shifts heating windward', () => {
    const grid = createSurfaceGrid(4.69, 1.95);
    const area = grid.cellArea.reduce((a, b) => a + b, 0);
    expect(area).toBeCloseTo(grid.totalArea, 8);
    const head = computeSurfaceFlux(grid, 1e6, 2e5, 0);
    expect(Math.max(...head.qConv)).toBeCloseTo(1e6, 0);
    const shifted = computeSurfaceFlux(grid, 1e6, 2e5, 0.2);
    const ix = 8;
    expect(shifted.qTotal[ix * grid.nPhi]).toBeGreaterThan(
      shifted.qTotal[ix * grid.nPhi + grid.nPhi / 2],
    );
  });
});
