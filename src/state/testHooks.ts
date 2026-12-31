import { playback } from './playback';
import { useSimulationStore } from './store';
import type { BuiltinPresetId } from '../physics/types';

/** Small, opt-in integration surface; never installed in a normal app launch. */
export function installTestHooks(): () => void {
  if (new URLSearchParams(window.location.search).get('e2e') !== '1') return () => {};
  const hooks = {
    get ready() {
      const state = useSimulationStore.getState();
      return !!state.result && !state.loading;
    },
    applyPreset: (id: BuiltinPresetId) => useSimulationStore.getState().applyPreset(id),
    getScenario: () => structuredClone(useSimulationStore.getState().scenario),
    exportCsv: () => useSimulationStore.getState().exportCsv(),
    saveScenario: () => useSimulationStore.getState().saveScenario(),
    loadScenario: () => useSimulationStore.getState().loadScenario(),
    getPeakScrubTimes: () => {
      const result = useSimulationStore.getState().result;
      return result ? [0, result.events.find(event => event.type === 'peak-heating')?.t ?? 0, result.meta.duration] : [];
    },
    seek: (time: number) => playback.seek(time),
    setPlaying: (playing: boolean) => playback.setPlaying(playing),
    getSkipApexTime: () => {
      const result = useSimulationStore.getState().result;
      if (result?.scenario.preset !== 'skip-entry') return null;
      const { altitude, t } = result.scalars;
      for (let i = 1; i < altitude.length - 1; i++) {
        if (altitude[i] > altitude[i - 1] && altitude[i] >= altitude[i + 1]) return t[i];
      }
      return null;
    },
    getState: () => {
      const state = useSimulationStore.getState();
      return {
        ...playback.getSnapshot(),
        preset: state.scenario.preset,
        loading: state.loading,
        error: state.error,
        samples: state.result?.scalars.t.length ?? 0,
        events: state.result?.events.length ?? 0,
        peakTime: state.result?.events.find((event) => event.type === 'peak-heating')?.t ?? 0,
      };
    },
  };
  Object.assign(window, { __reentryTest: hooks });
  return () => { Reflect.deleteProperty(window, '__reentryTest'); };
}
