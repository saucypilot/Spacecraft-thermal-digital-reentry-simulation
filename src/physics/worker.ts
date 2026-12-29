import { collectTransferables, type SimulateWorkerRequest, type SimulateWorkerResponse } from './protocol';
import { simulate } from './simulate';

/** Pure request handler (also directly callable in Node unit tests). */
export function handleSimulateRequest(req: SimulateWorkerRequest): SimulateWorkerResponse {
  const id = typeof req?.id === 'number' ? req.id : -1;
  try {
    if (!req || typeof req !== 'object' || !req.scenario || typeof req.scenario !== 'object') {
      throw new Error('Invalid simulation request: missing scenario');
    }
    const result = simulate(req.scenario);
    return { id, ok: true, result };
  } catch (error) {
    return {
      id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

// Register inside a dedicated Web Worker (never in window / Node main thread).
if (typeof document === 'undefined' && typeof self !== 'undefined' && 'onmessage' in self) {
  const ctx = self as unknown as {
    onmessage: ((ev: MessageEvent<SimulateWorkerRequest>) => void) | null;
    postMessage: (message: SimulateWorkerResponse, transfer: Transferable[]) => void;
  };
  ctx.onmessage = (ev: MessageEvent<SimulateWorkerRequest>) => {
    const response = handleSimulateRequest(ev.data);
    if (response.ok) {
      ctx.postMessage(response, collectTransferables(response.result));
    } else {
      ctx.postMessage(response, []);
    }
  };
}
