export interface PlaybackSnapshot {
  time: number;
  duration: number;
  playing: boolean;
  speed: number;
}

export interface FrameScheduler {
  request(callback: (timestamp: number) => void): number;
  cancel(id: number): void;
}

const browserScheduler: FrameScheduler = {
  request: (callback) => requestAnimationFrame(callback),
  cancel: (id) => cancelAnimationFrame(id),
};

/** One mission-relative clock. React snapshots update at 20 Hz; renderers can subscribe per frame. */
export class PlaybackEngine {
  private snapshot: PlaybackSnapshot = { time: 0, duration: 0, playing: false, speed: 1 };
  private currentTime = 0;
  private listeners = new Set<() => void>();
  private frameListeners = new Set<(time: number) => void>();
  private frame: number | null = null;
  private previous: number | null = null;
  private lastPublished = -Infinity;
  private active = false;
  private visible = true;

  constructor(private scheduler: FrameScheduler = browserScheduler) {}

  get time(): number { return this.currentTime; }
  getSnapshot = (): PlaybackSnapshot => this.snapshot;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  subscribeFrame = (listener: (time: number) => void): (() => void) => {
    this.frameListeners.add(listener);
    return () => { this.frameListeners.delete(listener); };
  };

  private publish(): void {
    this.snapshot = { ...this.snapshot, time: this.currentTime };
    for (const listener of this.listeners) listener();
  }

  private notifyFrame(): void {
    for (const listener of this.frameListeners) listener(this.currentTime);
  }

  private schedule(): void {
    if (this.frame === null && this.active && this.visible && this.snapshot.playing) {
      this.frame = this.scheduler.request(this.tick);
    }
  }

  private cancel(): void {
    if (this.frame !== null) this.scheduler.cancel(this.frame);
    this.frame = null;
    this.previous = null;
  }

  private tick = (timestamp: number): void => {
    this.frame = null;
    if (!this.active || !this.visible || !this.snapshot.playing) return;
    const dt = this.previous === null ? 0 : Math.max(0, timestamp - this.previous) / 1000;
    this.previous = timestamp;
    this.currentTime = Math.min(this.snapshot.duration, this.currentTime + dt * this.snapshot.duration / 60 * this.snapshot.speed);
    const ended = this.currentTime >= this.snapshot.duration;
    if (ended) this.snapshot = { ...this.snapshot, playing: false };
    this.notifyFrame();
    if (ended || timestamp - this.lastPublished >= 50) {
      this.lastPublished = timestamp;
      this.publish();
    }
    this.schedule();
  };

  start(): void {
    this.active = true;
    this.schedule();
  }

  stop(): void {
    this.active = false;
    this.cancel();
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.cancel();
    this.schedule();
  }

  setDuration(duration: number): void {
    this.cancel();
    this.currentTime = 0;
    this.snapshot = { ...this.snapshot, duration: Number.isFinite(duration) ? Math.max(0, duration) : 0, playing: false };
    this.notifyFrame();
    this.publish();
  }

  seek(time: number): void {
    if (!Number.isFinite(time)) return;
    this.currentTime = Math.max(0, Math.min(this.snapshot.duration, time));
    if (this.currentTime >= this.snapshot.duration) this.snapshot = { ...this.snapshot, playing: false };
    this.cancel();
    this.notifyFrame();
    this.publish();
    this.schedule();
  }

  setPlaying(playing: boolean): void {
    this.cancel();
    if (playing && this.currentTime >= this.snapshot.duration) this.currentTime = 0;
    this.snapshot = { ...this.snapshot, playing: playing && this.snapshot.duration > 0 };
    this.notifyFrame();
    this.publish();
    this.schedule();
  }

  toggle(): void { this.setPlaying(!this.snapshot.playing); }
  restart(): void { this.seek(0); this.setPlaying(true); }

  setSpeed(speed: number): void {
    if (![0.25, 0.5, 1, 2, 4].includes(speed)) return;
    this.cancel();
    this.snapshot = { ...this.snapshot, speed };
    this.publish();
    this.schedule();
  }
}

export const playback = new PlaybackEngine();
