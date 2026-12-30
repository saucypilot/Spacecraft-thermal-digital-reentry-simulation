import { describe, expect, it } from 'vitest';
import { BUILTIN_PRESET_IDS, createPreset } from '../src/physics/presets';
import { createScalarSample, sampleScalars, sampleSurface, sampleTps } from '../src/physics/sample';
import { simulate } from '../src/physics/simulate';
import { collectTransferables } from '../src/physics/protocol';
import { parseScenarioFile, resultToCsv, serializeScenarioFile } from '../src/physics/export';
import type { MaterialId, SimulationResult } from '../src/physics/types';

const results = new Map<string, SimulationResult>();
function result(id: 'apollo-lunar' | 'leo-return' | 'skip-entry') {
  let r = results.get(id);
  if (!r) {
    r = simulate(createPreset(id));
    results.set(id, r);
  }
  return r;
}

describe('full simulation', () => {
  it.each(BUILTIN_PRESET_IDS)('%s meets series and event contracts', (id) => {
    const r = result(id);
    const n = r.scalars.t.length;
    expect(n).toBe(Math.floor((r.meta.duration + 1e-8) / 0.2) + 1);
    expect(r.surface.t.length).toBe(r.tps.t.length);
    expect(r.surface.t[0]).toBe(0);
    expect(r.surface.t.at(-1)).toBe(r.meta.duration);
    expect(r.meta.nodes).toBe(37);
    expect(r.meta.nTheta * r.meta.nPhi).toBe(720);
    for (const series of Object.values(r.scalars)) {
      expect(series.length).toBe(n);
      expect(series.every(Number.isFinite)).toBe(true);
    }
    expect(r.surface.flux[0].length).toBe(720);
    expect(r.ablating.length).toBe(n);
    expect(r.ablating[0]).toBe(0);
    expect(r.ablating.includes(1)).toBe(true);
    expect(collectTransferables(r)).toContain(r.ablating.buffer);
    expect(r.tps.temp[0].length).toBe(37);
    expect(r.events.map((e) => e.t)).toEqual(r.events.map((e) => e.t).sort((a, b) => a - b));
    for (const type of ['entry-interface', 'peak-heating', 'drogue-deploy', 'ablation-onset']) {
      expect(r.events.some((e) => e.type === type)).toBe(true);
    }
    let heatLoad = 0;
    for (let i = 1; i < n; i++) {
      heatLoad += (r.scalars.qTotalStag[i - 1] + r.scalars.qTotalStag[i]) * 0.1;
    }
    expect(r.scalars.heatLoadStag[n - 1]).toBeCloseTo(heatLoad, 4);
    expect(collectTransferables(r).length).toBeGreaterThan(100);
    expect(r.summary.status).toBe('ok');
    expect(r.summary.wallMs).toBeLessThan(1500);
  });

  it('Apollo hits heating, g, pressure and TPS targets', () => {
    const r = result('apollo-lunar');
    expect(r.meta.duration).toBeGreaterThanOrEqual(350);
    expect(r.meta.duration).toBeLessThanOrEqual(900);
    expect(r.peaks.qTotal).toBeGreaterThan(1.5e6);
    expect(r.peaks.qTotal).toBeLessThan(5e6);
    expect(r.peaks.g).toBeGreaterThan(4);
    expect(r.peaks.g).toBeLessThan(10);
    expect(r.peaks.qDynamic).toBeGreaterThan(20000);
    expect(r.peaks.qDynamic).toBeLessThan(80000);
    expect(r.peaks.recession).toBeGreaterThan(0);
    expect(r.peaks.backfaceTemp).toBeLessThan(500);
  });

  it('LEO hits duration, flux and load targets', () => {
    const r = result('leo-return');
    expect(r.meta.duration).toBeGreaterThanOrEqual(700);
    expect(r.meta.duration).toBeLessThanOrEqual(1500);
    expect(r.peaks.qTotal).toBeGreaterThan(0.3e6);
    expect(r.peaks.qTotal).toBeLessThan(1.5e6);
    expect(r.peaks.g).toBeGreaterThan(2.5);
    expect(r.peaks.g).toBeLessThan(5);
    expect(r.peaks.recession).toBeGreaterThan(0);
  });

  it('skip dips, rebounds by at least 5 km and returns to 10 km', () => {
    const r = result('skip-entry');
    const a = r.scalars.altitude;
    let dip = -1;
    let apex = -1;
    for (let i = 1; i < a.length - 1; i++) {
      if (dip < 0 && a[i] <= a[i - 1] && a[i] < a[i + 1]) dip = i;
      else if (dip >= 0 && a[i] >= a[i - 1] && a[i] > a[i + 1]) {
        apex = i;
        break;
      }
    }
    expect(dip).toBeGreaterThan(0);
    expect(apex).toBeGreaterThan(dip);
    expect(a[dip]).toBeLessThan(80000);
    expect(a[apex] - a[dip]).toBeGreaterThan(5000);
    expect(a.at(-1)!).toBeLessThan(10500);
  });

  it.each(['avcoat', 'pica', 'carbon-phenolic'] as MaterialId[])('%s TPS runs and samples cleanly', (material) => {
    const scenario = createPreset('apollo-lunar');
    scenario.tps.material = material;
    const r = simulate(scenario);
    expect(r.summary.status).toBe('ok');
    expect(r.tps.temp.at(-1)!.every(Number.isFinite)).toBe(true);
    const sample = sampleScalars(r, 20.1, createScalarSample());
    expect(sample.t).toBeCloseTo(20.1);
    const n = r.meta.nTheta * r.meta.nPhi;
    const [flux, temp, rec, char, load] = Array.from({ length: 5 }, () => new Float32Array(n));
    sampleSurface(r, 20.1, flux, temp, rec, char, load);
    expect(flux.every(Number.isFinite)).toBe(true);
    const profile = new Float32Array(r.meta.nodes);
    sampleTps(r, 20.1, profile, new Float32Array(r.meta.nodes));
    expect(profile.every(Number.isFinite)).toBe(true);
  });

  it('scenario JSON and telemetry CSV export are valid', () => {
    const r = result('apollo-lunar');
    expect(parseScenarioFile(serializeScenarioFile(r.scenario))).toEqual(r.scenario);
    expect(() => parseScenarioFile('oops')).toThrow();
    const lines = resultToCsv(r).trimEnd().split('\n');
    expect(lines.length).toBe(r.scalars.t.length + 4);
    expect(lines[0].startsWith('#')).toBe(true);
    expect(lines[3].split(',').length).toBe(lines[4].split(',').length);
  });
});
