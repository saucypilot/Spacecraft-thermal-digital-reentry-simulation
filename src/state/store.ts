import { create } from 'zustand';
import { getSimulationClient, isStaleSimulationError } from '../physics/client';
import { parseScenarioFile, resultToCsv, serializeScenarioFile } from '../physics/export';
import { createPreset, sanitizeScenario } from '../physics/presets';
import type { BuiltinPresetId, Scenario, SimulationResult } from '../physics/types';
import type { ReentryBridge } from '../types/global';
import { playback, type PlaybackEngine } from './playback';
import type { EarthScale } from '../viz/earthTrack';

export type PanelId = 'left' | 'middle' | 'right';

interface SimulationRunner {
  run(scenario: Scenario): Promise<SimulationResult>;
  cancelPending(): void;
}

interface StoreDependencies {
  runner?: SimulationRunner;
  engine?: PlaybackEngine;
  bridge?: () => ReentryBridge | undefined;
}

export interface SimulationState {
  scenario: Scenario;
  result: SimulationResult | null;
  loading: boolean;
  ioBusy: boolean;
  error: string | null;
  drawerOpen: boolean;
  maximizedPanel: PanelId | null;
  viewOptions: { earthScale: EarthScale; follow: boolean; closeupCamera: 'chase' | 'front' | 'side' };
  applyScenario(scenario: Scenario): Promise<void>;
  applyPreset(id: BuiltinPresetId): Promise<void>;
  cancelRun(): void;
  setDrawerOpen(open: boolean): void;
  toggleMaximize(panel: PanelId): void;
  setEarthScale(scale: EarthScale): void;
  setEarthFollow(follow: boolean): void;
  clearError(): void;
  exportCsv(): Promise<void>;
  saveScenario(): Promise<void>;
  loadScenario(): Promise<void>;
}

const message = (error: unknown) => error instanceof Error ? error.message : String(error);

/** Injectable dependencies let race/file behavior be tested without a browser or worker. */
export function createSimulationStore(dependencies: StoreDependencies = {}) {
  const engine = dependencies.engine ?? playback;
  const runner = () => dependencies.runner ?? getSimulationClient();
  const bridge = dependencies.bridge ?? (() => typeof window === 'undefined' ? undefined : window.reentry);
  let epoch = 0;
  return create<SimulationState>((set, get) => {
    const fileAction = async (action: (api: ReentryBridge) => Promise<void>) => {
      if (get().ioBusy) return;
      set({ ioBusy: true, error: null });
      try {
        const api = bridge();
        if (!api) throw new Error('File dialogs are available in the REENTRY desktop app.');
        await action(api);
      } catch (error) {
        set({ error: message(error) });
      } finally {
        set({ ioBusy: false });
      }
    };
    return {
      scenario: createPreset('apollo-lunar'),
      result: null,
      loading: false,
      ioBusy: false,
      error: null,
      drawerOpen: false,
      maximizedPanel: null,
      viewOptions: { earthScale: 'exaggerated', follow: false, closeupCamera: 'chase' },
      applyScenario: async (input) => {
        const request = ++epoch;
        engine.setDuration(0);
        set({ loading: true, result: null, error: null });
        try {
          const scenario = sanitizeScenario(input);
          set({ scenario });
          const result = await runner().run(scenario);
          if (request !== epoch) return;
          set({ scenario: result.scenario, result, loading: false });
          engine.setDuration(result.meta.duration);
          engine.setPlaying(true);
        } catch (error) {
          if (request !== epoch) return;
          set({ loading: false, error: isStaleSimulationError(error) ? null : message(error) });
        }
      },
      applyPreset: (id) => get().applyScenario(createPreset(id)),
      cancelRun: () => {
        ++epoch;
        runner().cancelPending();
        engine.setPlaying(false);
        set({ loading: false });
      },
      setDrawerOpen: (drawerOpen) => set({ drawerOpen }),
      toggleMaximize: (panel) => set((state) => ({ maximizedPanel: state.maximizedPanel === panel ? null : panel })),
      setEarthScale: (earthScale) => set((state) => ({ viewOptions: { ...state.viewOptions, earthScale } })),
      setEarthFollow: (follow) => set((state) => ({ viewOptions: { ...state.viewOptions, follow } })),
      clearError: () => set({ error: null }),
      exportCsv: () => {
        const result = get().result;
        if (!result || get().loading) return Promise.resolve();
        return fileAction(async (api) => {
          const response = await api.saveTextFile({
            title: 'Export telemetry CSV',
            defaultPath: `reentry-${result.scenario.preset}-telemetry.csv`,
            filters: [{ name: 'CSV telemetry', extensions: ['csv'] }],
            content: resultToCsv(result),
          });
          if (response.error) throw new Error(response.error);
        });
      },
      saveScenario: () => {
        const scenario = get().scenario;
        return fileAction(async (api) => {
          const response = await api.saveTextFile({
            title: 'Save scenario',
            defaultPath: `reentry-${scenario.preset}.json`,
            filters: [{ name: 'REENTRY scenario', extensions: ['json'] }],
            content: serializeScenarioFile(scenario),
          });
          if (response.error) throw new Error(response.error);
        });
      },
      loadScenario: () => fileAction(async (api) => {
        const response = await api.openTextFile({
          title: 'Load scenario',
          filters: [{ name: 'REENTRY scenario', extensions: ['json'] }],
        });
        if (response.error) throw new Error(response.error);
        if (!response.opened) return;
        if (typeof response.content !== 'string') throw new Error('Scenario file contains no text.');
        await get().applyScenario(parseScenarioFile(response.content));
      }),
    };
  });
}

export const useSimulationStore = createSimulationStore();
