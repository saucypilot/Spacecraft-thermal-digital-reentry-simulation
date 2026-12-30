import { describe, expect, it, vi } from 'vitest';
import { createSimulationStore } from '../src/state/store';
import { PlaybackEngine } from '../src/state/playback';
import { createPreset } from '../src/physics/presets';
import { createScalarSample } from '../src/physics/sample';
import { parseScenarioFile, resultToCsv, serializeScenarioFile } from '../src/physics/export';
import type { Scenario, ScalarSeries, SimulationResult } from '../src/physics/types';
import type { ReentryBridge } from '../src/types/global';

function fixture(scenario = createPreset('apollo-lunar')): SimulationResult {
  const scalars = Object.fromEntries(Object.keys(createScalarSample()).map((key) => [key, new Float64Array(2)])) as unknown as ScalarSeries;
  scalars.t[1] = 60;
  scalars.altitude[0] = 120_000;
  scalars.gamma[0] = -Math.PI / 6;
  scalars.heatLoadStag[1] = 2e6;
  scalars.recession[1] = 0.002;
  return {
    scenario, scalars, ablating: new Uint8Array(scalars.t.length),
    meta: { duration: 60, outputStep: 0.2, surfaceStep: 1, nodes: 1, nTheta: 1, nPhi: 1, nLayers: [1, 0, 0] },
    surface: { t: new Float64Array([0]), flux: [], temp: [], recession: [], char: [], load: [] },
    tps: { t: new Float64Array([0]), temp: [], charFrac: [], position: new Float32Array([0]) },
    events: [],
    peaks: { qTotal: 0, heatLoad: 2e6, g: 0, qDynamic: 0, backfaceTemp: 300, recession: 0.002, massLoss: 0 },
    limits: { backfaceWarnK: 450, backfaceLimitK: 500, marginWarnFrac: 0.25 },
    summary: { status: 'ok', wallMs: 1 },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function setup(api?: Partial<ReentryBridge>) {
  const requests: ReturnType<typeof deferred<SimulationResult>>[] = [];
  const runner = {
    run: vi.fn((_scenario: Scenario) => {
      const request = deferred<SimulationResult>();
      requests.push(request);
      return request.promise;
    }),
    cancelPending: vi.fn(),
  };
  const engine = new PlaybackEngine({ request: () => 1, cancel: () => {} });
  const bridge: ReentryBridge = {
    saveTextFile: vi.fn(async () => ({ saved: true })),
    openTextFile: vi.fn(async () => ({ opened: false })),
    getAppInfo: vi.fn(),
    ...api,
  };
  const store = createSimulationStore({ runner, engine, bridge: () => bridge });
  return { store, engine, requests, runner, bridge };
}

describe('simulation store', () => {
  it('accepts the current result, resets playback and autoplays', async () => {
    const { store, engine, requests } = setup();
    const run = store.getState().applyPreset('apollo-lunar');
    expect(store.getState()).toMatchObject({ loading: true, result: null });
    requests[0].resolve(fixture());
    await run;
    expect(store.getState()).toMatchObject({ loading: false, error: null });
    expect(engine.getSnapshot()).toMatchObject({ time: 0, duration: 60, playing: true });
  });

  it.each(['success', 'failure'])('ignores stale %s after a newer run', async (kind) => {
    const { store, requests } = setup();
    const old = store.getState().applyPreset('apollo-lunar');
    const latest = store.getState().applyPreset('leo-return');
    requests[1].resolve(fixture(createPreset('leo-return')));
    await latest;
    if (kind === 'success') requests[0].resolve(fixture());
    else requests[0].reject(new Error('Old worker error'));
    await old;
    expect(store.getState().scenario.preset).toBe('leo-return');
    expect(store.getState().result?.scenario.preset).toBe('leo-return');
    expect(store.getState().error).toBeNull();
  });

  it('clears old data during recompute and exposes failures without autoplay', async () => {
    const { store, engine, requests, bridge } = setup();
    const run = store.getState().applyPreset('apollo-lunar');
    requests[0].resolve(fixture());
    await run;
    const failing = store.getState().applyPreset('leo-return');
    expect(store.getState().result).toBeNull();
    expect(engine.getSnapshot().playing).toBe(false);
    await store.getState().exportCsv();
    expect(bridge.saveTextFile).not.toHaveBeenCalled();
    requests[1].reject(new Error('Worker failed'));
    await failing;
    expect(store.getState()).toMatchObject({ loading: false, result: null, error: 'Worker failed' });
  });

  it('cancels pending mount work without letting it overwrite a remount', async () => {
    const { store, requests, runner } = setup();
    const old = store.getState().applyPreset('apollo-lunar');
    store.getState().cancelRun();
    const latest = store.getState().applyPreset('skip-entry');
    requests[0].resolve(fixture());
    await old;
    expect(store.getState().loading).toBe(true);
    requests[1].resolve(fixture(createPreset('skip-entry')));
    await latest;
    expect(runner.cancelPending).toHaveBeenCalledOnce();
    expect(store.getState().scenario.preset).toBe('skip-entry');
  });

  it('treats file cancellation as benign and displays returned/rejected errors', async () => {
    const { store, bridge } = setup();
    await store.getState().loadScenario();
    expect(store.getState().error).toBeNull();
    vi.mocked(bridge.openTextFile).mockResolvedValueOnce({ opened: false, error: 'Read denied' });
    await store.getState().loadScenario();
    expect(store.getState().error).toBe('Read denied');
    vi.mocked(bridge.saveTextFile).mockRejectedValueOnce(new Error('Dialog failed'));
    await store.getState().saveScenario();
    expect(store.getState()).toMatchObject({ ioBusy: false, error: 'Dialog failed' });
  });

  it('loads scheduled custom scenarios, and saves the applied scenario', async () => {
    const scenario = createPreset('skip-entry');
    scenario.preset = 'custom';
    scenario.name = 'Custom scheduled return';
    const { store, requests, bridge, runner } = setup({
      openTextFile: vi.fn(async () => ({ opened: true, content: serializeScenarioFile(scenario) })),
    });
    const loading = store.getState().loadScenario();
    await Promise.resolve();
    expect(runner.run).toHaveBeenCalledWith(scenario);
    requests[0].resolve(fixture(scenario));
    await loading;
    await store.getState().saveScenario();
    const request = vi.mocked(bridge.saveTextFile).mock.calls[0][0];
    expect(parseScenarioFile(request.content)).toEqual(scenario);
    expect(request.defaultPath).toBe('reentry-custom.json');
  });

  it('reports malformed files and unavailable desktop APIs without rerunning', async () => {
    const { store, runner } = setup({ openTextFile: vi.fn(async () => ({ opened: true, content: 'invalid json' })) });
    await store.getState().loadScenario();
    expect(store.getState().error).toContain('not valid JSON');
    expect(runner.run).not.toHaveBeenCalled();
    const browserStore = createSimulationStore({ bridge: () => undefined });
    await browserStore.getState().saveScenario();
    expect(browserStore.getState().error).toContain('desktop app');
  });

  it('exports the accepted result and prevents simultaneous file dialogs', async () => {
    const dialog = deferred<{ saved: boolean }>();
    const { store, requests, bridge } = setup({ saveTextFile: vi.fn(() => dialog.promise) });
    const run = store.getState().applyPreset('apollo-lunar');
    const result = fixture();
    requests[0].resolve(result);
    await run;
    const exporting = store.getState().exportCsv();
    await store.getState().saveScenario();
    expect(bridge.saveTextFile).toHaveBeenCalledOnce();
    expect(vi.mocked(bridge.saveTextFile).mock.calls[0][0].content).toBe(resultToCsv(result));
    dialog.resolve({ saved: false });
    await exporting;
    expect(store.getState()).toMatchObject({ ioBusy: false, error: null });
  });
});

describe('Phase 3 file contracts', () => {
  it('preserves all custom schedule fields through versioned JSON', () => {
    const scenario = createPreset('skip-entry');
    scenario.preset = 'custom';
    scenario.maxTime = 2000;
    scenario.stopAltitude = 5000;
    expect(parseScenarioFile(serializeScenarioFile(scenario))).toEqual(scenario);
    expect(() => parseScenarioFile('{"format":"unknown","scenario":{}}')).toThrow('Unsupported');
    expect(() => parseScenarioFile('{"entry":{},"vehicle":{},"tps":{}}')).toThrow('required');
  });

  it('exports exactly 17 columns, three comments, and correct display conversions', () => {
    const lines = resultToCsv(fixture()).trimEnd().split('\n');
    expect(lines.slice(0, 3).every((line) => line.startsWith('#'))).toBe(true);
    expect(lines[3]).toBe('t_s,altitude_km,velocity_m_s,mach,gamma_deg,dynamic_pressure_pa,q_conv_W_m2,q_rad_W_m2,q_total_W_m2,heat_load_MJ_m2,surface_temp_K,backface_temp_K,recession_mm,remaining_ablator_mm,mass_loss_kg,load_factor_g,shock_standoff_m');
    expect(lines[4].split(',')).toHaveLength(17);
    expect(Number(lines[4].split(',')[1])).toBe(120);
    expect(Number(lines[4].split(',')[4])).toBe(-30);
    expect(Number(lines[5].split(',')[9])).toBe(2);
    expect(Number(lines[5].split(',')[12])).toBe(2);
  });
});
