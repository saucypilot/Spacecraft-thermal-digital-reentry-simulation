import type { SimulateWorkerRequest, SimulateWorkerResponse } from './protocol';
import type { Scenario, SimulationResult } from './types';

/** Rejected promise error for requests superseded by a newer run() call (latest-wins semantics). */
export class StaleSimulationError extends Error {
  readonly requestId: number;
  constructor(requestId: number) {
    super(`Simulation request #${requestId} superseded by a newer scenario run`);
    this.name = 'StaleSimulationError';
    this.requestId = requestId;
  }
}

export function isStaleSimulationError(error: unknown): error is StaleSimulationError {
  return error instanceof StaleSimulationError || (error instanceof Error && error.name === 'StaleSimulationError');
}

/** Minimal transport abstraction so tests can inject mock workers without a DOM Worker global. */
export interface WorkerTransport {
  postMessage(message: SimulateWorkerRequest): void;
  terminate(): void;
  setCallbacks(callbacks: {
    onMessage: (msg: SimulateWorkerResponse) => void;
    onError: (error: Error) => void;
  }): void;
}

/** Create a module Web Worker transport (bundled by Vite via new URL('./worker.ts', import.meta.url)). */
export function createBrowserWorkerTransport(): WorkerTransport {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  return {
    postMessage: (message) => worker.postMessage(message),
    terminate: () => worker.terminate(),
    setCallbacks: ({ onMessage, onError }) => {
      worker.onmessage = (ev: MessageEvent<SimulateWorkerResponse>) => onMessage(ev.data);
      worker.onerror = (ev: ErrorEvent) => {
        ev.preventDefault?.();
        onError(new Error(ev.message || 'Simulation worker runtime error'));
      };
      worker.onmessageerror = () => onError(new Error('Simulation worker message deserialization failed'));
    },
  };
}

interface PendingEntry {
  id: number;
  resolve: (result: SimulationResult) => void;
  reject: (error: Error) => void;
}

/**
 * Latest-wins simulation worker client.
 * - Each run() gets a monotonically increasing request id.
 * - Calling run() rejects all older still-pending promises with StaleSimulationError and ignores
 *   any late responses carrying superseded request ids.
 * - Worker execution errors (ok: false) reject with Error(message); worker crashes reject all
 *   pending requests and reset the transport so the next run() spawns a fresh worker.
 */
export class SimulationClient {
  private transport: WorkerTransport | null = null;
  private nextId = 1;
  private latestId = 0;
  private readonly pending = new Map<number, PendingEntry>();
  private disposed = false;

  constructor(private readonly transportFactory?: () => WorkerTransport) {}

  private ensureTransport(): WorkerTransport {
    if (this.transport) return this.transport;
    const factory = this.transportFactory ?? createBrowserWorkerTransport;
    const t = factory();
    t.setCallbacks({
      onMessage: (msg) => this.handleMessage(msg),
      onError: (err) => this.handleFatal(err),
    });
    this.transport = t;
    return t;
  }

  private handleMessage(msg: SimulateWorkerResponse): void {
    if (!msg || typeof msg.id !== 'number') return;
    const entry = this.pending.get(msg.id);
    // Unknown id = superseded/cancelled request or late duplicate -> ignore (stale-result guard).
    if (!entry) return;
    this.pending.delete(msg.id);

    if (msg.id !== this.latestId) {
      entry.reject(new StaleSimulationError(msg.id));
      return;
    }

    if (msg.ok) {
      entry.resolve(msg.result);
    } else {
      entry.reject(new Error(msg.error || 'Simulation failed'));
    }
  }

  private handleFatal(err: Error): void {
    this.transport?.terminate();
    this.transport = null;
    const all = Array.from(this.pending.values());
    this.pending.clear();
    for (const p of all) p.reject(err);
  }

  run(scenario: Scenario): Promise<SimulationResult> {
    if (this.disposed) {
      return Promise.reject(new Error('SimulationClient has been disposed'));
    }
    const id = this.nextId++;
    this.latestId = id;

    // Reject superseded in-flight requests immediately; their late responses are ignored above.
    for (const [oldId, entry] of this.pending) {
      if (oldId < id) {
        this.pending.delete(oldId);
        entry.reject(new StaleSimulationError(oldId));
      }
    }

    const transport = this.ensureTransport();
    return new Promise<SimulationResult>((resolve, reject) => {
      this.pending.set(id, { id, resolve, reject });
      try {
        transport.postMessage({ id, scenario });
      } catch (err) {
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  /** Cancel all outstanding requests without terminating the worker. */
  cancelPending(): void {
    const all = Array.from(this.pending.values());
    this.pending.clear();
    this.latestId = this.nextId++;
    for (const p of all) p.reject(new StaleSimulationError(p.id));
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelPending();
    this.transport?.terminate();
    this.transport = null;
  }
}

let sharedClient: SimulationClient | null = null;

/** Lazily constructed singleton used by the renderer store. */
export function getSimulationClient(): SimulationClient {
  if (!sharedClient) sharedClient = new SimulationClient();
  return sharedClient;
}
