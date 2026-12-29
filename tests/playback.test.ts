import { describe, expect, it } from 'vitest';
import { PlaybackEngine, type FrameScheduler } from '../src/state/playback';

function clock() {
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

describe('mission-relative playback', () => {
  it.each([0.25, 0.5, 1, 2, 4])('advances at %sx with a full mission in 60 seconds at 1x', (speed) => {
    const { engine, tick } = clock();
    engine.setDuration(600);
    engine.setSpeed(speed);
    engine.start();
    engine.setPlaying(true);
    tick(0);
    tick(1000);
    expect(engine.time).toBe(10 * speed);
  });

  it('clamps at end, auto-pauses, and plays again from zero', () => {
    const { engine, tick, frames } = clock();
    engine.setDuration(60);
    engine.start();
    engine.setPlaying(true);
    tick(0);
    tick(70_000);
    expect(engine.getSnapshot()).toMatchObject({ time: 60, playing: false });
    expect(frames.size).toBe(0);
    engine.toggle();
    expect(engine.getSnapshot()).toMatchObject({ time: 0, playing: true });
  });

  it('publishes paused seeks immediately with stable cached snapshots', () => {
    const { engine } = clock();
    engine.setDuration(100);
    const initial = engine.getSnapshot();
    expect(engine.getSnapshot()).toBe(initial);
    let updates = 0;
    engine.subscribe(() => updates++);
    engine.seek(42);
    expect(updates).toBe(1);
    expect(engine.getSnapshot()).toMatchObject({ time: 42, playing: false });
    expect(initial.time).toBe(0);
    engine.seek(-20);
    expect(engine.time).toBe(0);
    engine.seek(Infinity);
    expect(engine.time).toBe(0);
  });

  it('throttles React, delivers per-frame callbacks, and removes subscribers', () => {
    const { engine, tick } = clock();
    engine.setDuration(600);
    engine.start();
    engine.setPlaying(true);
    let react = 0;
    let rendered = 0;
    const unsubscribe = engine.subscribe(() => react++);
    const unframe = engine.subscribeFrame(() => rendered++);
    [0, 10, 20, 30, 40, 50].forEach(tick);
    expect(react).toBe(2);
    expect(rendered).toBe(6);
    expect(engine.time).toBeCloseTo(0.5);
    unsubscribe();
    unframe();
    tick(100);
    expect(react).toBe(2);
    expect(rendered).toBe(6);
  });

  it('does not jump across hidden time or create duplicate loops', () => {
    const { engine, tick, frames } = clock();
    engine.setDuration(600);
    engine.start();
    engine.start();
    engine.setPlaying(true);
    expect(frames.size).toBe(1);
    tick(0);
    tick(1000);
    engine.setVisible(false);
    expect(frames.size).toBe(0);
    engine.setVisible(true);
    tick(100_000);
    expect(engine.time).toBe(10);
    tick(101_000);
    expect(engine.time).toBe(20);
    engine.stop();
    expect(frames.size).toBe(0);
  });

  it('replaces the mission paused at zero and ignores invalid speeds/durations', () => {
    const { engine } = clock();
    engine.setDuration(60);
    engine.seek(30);
    engine.setPlaying(true);
    engine.setDuration(120);
    expect(engine.getSnapshot()).toMatchObject({ time: 0, duration: 120, playing: false });
    engine.setSpeed(NaN);
    expect(engine.getSnapshot().speed).toBe(1);
    engine.setDuration(NaN);
    engine.setPlaying(true);
    expect(engine.getSnapshot()).toMatchObject({ duration: 0, playing: false });
  });
});
