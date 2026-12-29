import { useSyncExternalStore } from 'react';
import { playback } from './playback';

export function usePlaybackTime(): number {
  return useSyncExternalStore(playback.subscribe, playback.getSnapshot).time;
}
