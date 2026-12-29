import { describe, expect, it } from 'vitest';
import { SimulationClient, StaleSimulationError, type WorkerTransport } from '../src/physics/client';
import { createPreset } from '../src/physics/presets';
import type { SimulateWorkerRequest, SimulateWorkerResponse } from '../src/physics/protocol';

function mockTransport() {
  let callbacks: { onMessage: (m: SimulateWorkerResponse) => void; onError: (e: Error) => void };
  const sent: SimulateWorkerRequest[] = [];
  let terminated = false;
  const transport: WorkerTransport = {
    postMessage: (m) => sent.push(m),
    terminate: () => { terminated = true; },
    setCallbacks: (cb) => { callbacks = cb; },
  };
  return { transport, sent, emit: (m: SimulateWorkerResponse) => callbacks.onMessage(m), fail: (e: Error) => callbacks.onError(e), isTerminated: () => terminated };
}

describe('worker client', () => {
  it('rejects superseded requests and ignores late results', async () => {
    const mock = mockTransport();
    const client = new SimulationClient(() => mock.transport);
    const scenario = createPreset('apollo-lunar');
    const first = client.run(scenario);
    const rejected = expect(first).rejects.toBeInstanceOf(StaleSimulationError);
    const second = client.run(scenario);
    await rejected;
    mock.emit({ id: mock.sent[0].id, ok: false, error: 'late failure' });
    mock.emit({ id: mock.sent[1].id, ok: true, result: { scenario } as never });
    await expect(second).resolves.toMatchObject({ scenario });
    client.dispose();
    expect(mock.isTerminated()).toBe(true);
    await expect(client.run(scenario)).rejects.toThrow('disposed');
  });

  it('propagates worker errors and can recover after a crash', async () => {
    const first = mockTransport();
    const second = mockTransport();
    let count = 0;
    const client = new SimulationClient(() => (count++ === 0 ? first.transport : second.transport));
    const scenario = createPreset('apollo-lunar');
    const failed = client.run(scenario);
    first.emit({ id: first.sent[0].id, ok: false, error: 'bad scenario' });
    await expect(failed).rejects.toThrow('bad scenario');
    const crashed = client.run(scenario);
    first.fail(new Error('worker crashed'));
    await expect(crashed).rejects.toThrow('worker crashed');
    const recovered = client.run(scenario);
    second.emit({ id: second.sent[0].id, ok: true, result: { scenario } as never });
    await expect(recovered).resolves.toMatchObject({ scenario });
    client.dispose();
  });
});
