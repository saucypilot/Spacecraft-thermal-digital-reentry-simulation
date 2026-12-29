import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createSimulationStore } from '../src/state/store';
import { PlaybackEngine, type FrameScheduler } from '../src/state/playback';
import { createPreset, sanitizeScenario } from '../src/physics/presets';
import { simulate } from '../src/physics/simulate';
import { createScalarSample, sampleScalars, sampleTps } from '../src/physics/sample';
import { serializeScenarioFile } from '../src/physics/export';
import { extremaIndices } from '../src/ui/chartGeometry';
import { formatMissionTime } from '../src/ui/Timeline';
import { EntryProfileChart } from '../src/ui/Charts';
import type { Scenario, SimulationResult } from '../src/physics/types';
import type { ReentryBridge } from '../src/types/global';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function manualClock() {
  let next = 0;
  const frames = new Map<number, (time: number) => void>();
  const scheduler: FrameScheduler = {
    request(callback) { frames.set(++next, callback); return next; },
    cancel(id) { frames.delete(id); },
  };
  const engine = new PlaybackEngine(scheduler);
  const tick = (time: number) => {
    const callbacks = [...frames.values()];
    frames.clear();
    callbacks.forEach((callback) => callback(time));
  };
  return { engine, tick, frames };
}

function fixture(scenario = createPreset('apollo-lunar')): SimulationResult {
  const result = simulate(scenario);
  return result;
}

function setupStore(api?: Partial<ReentryBridge>) {
  const requests: ReturnType<typeof deferred<SimulationResult>>[] = [];
  const runner = {
    run: vi.fn((_scenario: Scenario) => {
      const request = deferred<SimulationResult>();
      requests.push(request);
      return request.promise;
    }),
    cancelPending: vi.fn(),
  };
  const engine = manualClock().engine;
  const bridge: ReentryBridge = {
    saveTextFile: vi.fn(async () => ({ saved: true })),
    openTextFile: vi.fn(async () => ({ opened: false })),
    getAppInfo: vi.fn(),
    ...api,
  };
  const store = createSimulationStore({ runner, engine, bridge: () => bridge });
  return { store, engine, requests, runner, bridge };
}

describe('Phase 3 clock / StrictMode / file regression probes', () => {
  it('survives StrictMode double-mount effect sequence without stale result or error', async () => {
    const { store, engine, requests, runner } = setupStore();
    const state = store.getState();
    // Mount 1
    state.applyScenario(state.scenario);
    // Cleanup 1 (React StrictMode)
    store.getState().cancelRun();
    engine.stop();
    // Mount 2
    engine.start();
    const remounted = store.getState();
    const second = remounted.applyScenario(remounted.scenario);
    requests[0].resolve(fixture());
    await Promise.resolve();
    expect(store.getState().result).toBeNull();
    expect(store.getState().error).toBeNull();
    requests[1].resolve(fixture(createPreset('apollo-lunar')));
    await second;
    expect(runner.cancelPending).toHaveBeenCalledOnce();
    expect(store.getState()).toMatchObject({ loading: false, error: null });
    expect(store.getState().result?.scenario.preset).toBe('apollo-lunar');
    expect(engine.getSnapshot()).toMatchObject({ time: 0, playing: true });
  });

  it('keeps snapshot identity stable between publishes and ignores cancelled frames', () => {
    const { engine, tick, frames } = manualClock();
    engine.setDuration(600);
    engine.start();
    engine.setVisible(false);
    engine.setPlaying(true);
    expect(frames.size).toBe(0);
    engine.setVisible(true);
    expect(frames.size).toBe(1);
    const snapshot = engine.getSnapshot();
    expect(engine.getSnapshot()).toBe(snapshot);
    tick(0);
    // A stale frame captured before cancel must not advance the clock twice
    const stale = [...frames.values()];
    engine.setPlaying(false);
    const paused = engine.getSnapshot();
    stale.forEach((callback) => callback(500));
    expect(engine.time).toBe(0);
    expect(engine.getSnapshot()).toBe(paused);
    engine.setPlaying(true);
    tick(0);
    tick(1000);
    expect(engine.time).toBeCloseTo(10);
  });

  it('preserves the previous result on file errors and resets ioBusy', async () => {
    const { store, requests, bridge } = setupStore({
      openTextFile: vi.fn(async () => ({ opened: true, content: 'not json' })),
      saveTextFile: vi.fn(async () => ({ saved: false, error: 'Disk full' })),
    });
    const run = store.getState().applyPreset('apollo-lunar');
    requests[0].resolve(fixture());
    await run;
    const accepted = store.getState().result;
    await store.getState().loadScenario();
    expect(store.getState().result).toBe(accepted);
    expect(store.getState().error).toMatch(/not valid JSON/);
    expect(store.getState().ioBusy).toBe(false);
    await store.getState().exportCsv();
    expect(store.getState()).toMatchObject({ ioBusy: false, error: 'Disk full', result: accepted });
    store.getState().clearError();
    expect(store.getState().error).toBeNull();
    expect(bridge.saveTextFile).toHaveBeenCalledOnce();
  });

  it('loads a scenario with basePreset so "Reset to preset" can recover from an error', async () => {
    const custom = sanitizeScenario({ ...createPreset('skip-entry'), preset: 'custom' });
    const { store, requests } = setupStore({
      openTextFile: vi.fn(async () => ({ opened: true, content: serializeScenarioFile(custom) })),
    });
    const loading = store.getState().loadScenario();
    await Promise.resolve();
    requests[0].reject(new Error('Worker failed'));
    await loading;
    expect(store.getState().scenario.basePreset).toBe('skip-entry');
    expect(store.getState().error).toBe('Worker failed');
    const recovery = store.getState().applyPreset(store.getState().scenario.basePreset ?? 'apollo-lunar');
    requests[1].resolve(fixture(createPreset('skip-entry')));
    await recovery;
    expect(store.getState()).toMatchObject({ error: null, loading: false });
    expect(store.getState().result?.scenario.preset).toBe('skip-entry');
  });

  it('clears the result on recompute and failure so old data cannot be mislabeled', async () => {
    const { store, requests } = setupStore();
    const first = store.getState().applyPreset('apollo-lunar');
    requests[0].resolve(fixture());
    await first;
    expect(store.getState().result).not.toBeNull();
    const second = store.getState().applyPreset('leo-return');
    expect(store.getState().result).toBeNull();
    expect(store.getState().loading).toBe(true);
    requests[1].reject(new Error('Worker failed'));
    await second;
    expect(store.getState()).toMatchObject({ result: null, loading: false, error: 'Worker failed' });
  });

  it('formats tenths and whole seconds with minute carry', () => {
    expect(formatMissionTime(59.95)).toBe('01:00.0');
    expect(formatMissionTime(653.2)).toBe('10:53.2');
    expect(formatMissionTime(NaN)).toBe('00:00.0');
  });
});

describe('Phase 3 chart and TPS semantics', () => {
  const result = simulate(createPreset('apollo-lunar'));
  const peak = result.events.find((event) => event.type === 'peak-heating')!.t;

  it('pins exact event samples in the rendered corridor within its point budget', () => {
    const markup = renderToStaticMarkup(createElement(EntryProfileChart, { result, time: peak, onSeek: () => {} }));
    const lines = [...markup.matchAll(/<polyline points="([^"]+)"/g)].map(match => match[1].split(' '));
    expect(lines).toHaveLength(2);
    expect(lines[0].length).toBeLessThanOrEqual(299);
    expect(lines[1].length).toBeLessThanOrEqual(300);
    const maxAlt = Math.max(1, ...Array.from(result.scalars.altitude, value => value / 1000));
    const maxVelocity = Math.max(1, ...Array.from(result.scalars.velocity, value => value / 1000));
    for (const event of result.events) {
      const sample = sampleScalars(result, event.t, createScalarSample());
      const x = 38 + sample.velocity / 1000 / maxVelocity * 310;
      const y = 103 - sample.altitude / 1000 / maxAlt * 93;
      expect(lines[0]).toContain(`${x.toFixed(2)},${y.toFixed(2)}`);
    }
  });

  it('downsampled heat-flux and corridor geometries retain global peaks and endpoints', () => {
    const s = result.scalars;
    const fluxIndices = extremaIndices([s.qTotalStag, s.qConvStag, s.qRadStag]);
    expect(fluxIndices.length).toBeLessThanOrEqual(300);
    expect(fluxIndices[0]).toBe(0);
    expect(fluxIndices[fluxIndices.length - 1]).toBe(s.t.length - 1);
    let peakIndex = 0;
    for (let i = 1; i < s.qTotalStag.length; i++) {
      if (s.qTotalStag[i] > s.qTotalStag[peakIndex]) peakIndex = i;
    }
    expect(fluxIndices).toContain(peakIndex);

    // EntryProfileChart downsamples by independent altitude/velocity extrema in time order,
    // so an event at peak heating need not be a vertex of the corridor polyline.
    const corridor = extremaIndices([s.altitude, s.velocity], 299);
    expect(corridor.length).toBeLessThanOrEqual(299);
    expect(corridor[0]).toBe(0);
    expect(corridor[corridor.length - 1]).toBe(s.t.length - 1);
    const L = 38, R = 348, TOP = 10, BOTTOM = 103;
    const maxAlt = Math.max(...Array.from(s.altitude, (a) => a / 1000));
    const maxVel = Math.max(...Array.from(s.velocity, (v) => v / 1000));
    const px = (v: number) => L + v / 1000 / maxVel * (R - L);
    const py = (a: number) => BOTTOM - a / 1000 / maxAlt * (BOTTOM - TOP);
    const eventX = px(s.velocity[peakIndex]);
    const eventY = py(s.altitude[peakIndex]);
    let maxDeviation = 0;
    for (let i = 1; i < corridor.length; i++) {
      const a = corridor[i - 1], b = corridor[i];
      if (peakIndex < a || peakIndex > b) continue;
      const x1 = px(s.velocity[a]), y1 = py(s.altitude[a]);
      const x2 = px(s.velocity[b]), y2 = py(s.altitude[b]);
      const dx = x2 - x1, dy = y2 - y1;
      const f = dx * dx + dy * dy > 0 ? ((eventX - x1) * dx + (eventY - y1) * dy) / (dx * dx + dy * dy) : 0;
      maxDeviation = Math.hypot(eventX - (x1 + f * dx), eventY - (y1 + f * dy));
    }
    expect(maxDeviation).toBeLessThan(6);
  });

  it('heat pulse backdrop resolves the heating peak within 10% of full height', () => {
    const { t, qTotalStag } = result.scalars;
    const count = Math.min(t.length, 300);
    const maxY = Math.max(1, result.peaks.qTotal);
    let minPulseY = 40;
    for (let point = 0; point < count; point++) {
      const index = Math.round(point * (t.length - 1) / Math.max(1, count - 1));
      const y = 40 - Math.log1p(9 * Math.max(0, qTotalStag[index]) / maxY) / Math.log(10) * 36;
      if (y < minPulseY) minPulseY = y;
    }
    expect(minPulseY).toBeLessThanOrEqual(4.5);
  });

  it('interpolated scalar and TPS samples agree on surface/back-face/recession at peak heating', () => {
    const scalar = sampleScalars(result, peak, createScalarSample());
    const temp = new Float32Array(result.meta.nodes);
    const char = new Float32Array(result.meta.nodes);
    sampleTps(result, peak, temp, char);
    expect(scalar.surfaceTemp).toBeLessThanOrEqual(result.scenario.tps.material === 'avcoat' ? 1801 : 3000);
    expect(scalar.backfaceTemp).toBeGreaterThanOrEqual(300);
    expect(scalar.backfaceTemp).toBeLessThanOrEqual(scalar.surfaceTemp);
    expect(char.length).toBe(result.meta.nodes);
    expect(temp.every(Number.isFinite)).toBe(true);
    expect(char.every((v) => v >= 0 && v <= 1)).toBe(true);
    expect(result.tps.position[0]).toBeGreaterThan(0);
    const dTotal = result.scenario.tps.ablatorThickness + result.scenario.tps.insulationThickness + result.scenario.tps.structureThickness;
    const lastHalfCell = result.scenario.tps.structureThickness / (2 * result.meta.nLayers[2]);
    expect(result.tps.position[result.tps.position.length - 1]).toBeCloseTo(dTotal - lastHalfCell, 6);
    // TPSProfile draws its dashed char-front at max(recession, charDepth)
    expect(scalar.charDepth).toBeCloseTo(scalar.recession, 6);
    const charredAhead = Array.from(char).filter((v, i) =>
      i < result.meta.nLayers[0] && result.tps.position[i] > scalar.recession && v > 0.05,
    );
    expect(charredAhead.length).toBeGreaterThan(0);
  });
});
