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
    seek: (time: number) => playback.seek(time),
    setPlaying: (playing: boolean) => playback.setPlaying(playing),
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
