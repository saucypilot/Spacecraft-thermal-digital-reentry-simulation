import type { Scenario, SimulationResult } from './types';

export interface SimulateWorkerRequest {
  id: number;
  scenario: Scenario;
}

export type SimulateWorkerResponse =
  | { id: number; ok: true; result: SimulationResult }
  | { id: number; ok: false; error: string };

/** Collect unique ArrayBuffers backing result typed arrays for zero-copy transfer. */
export function collectTransferables(result: SimulationResult): ArrayBuffer[] {
  const buffers = new Set<ArrayBuffer>();
  const add = (arr: ArrayBufferView) => {
    if (arr.buffer instanceof ArrayBuffer) buffers.add(arr.buffer);
  };
  for (const value of Object.values(result.scalars)) add(value);
  add(result.ablating);
  add(result.surface.t);
  for (const a of result.surface.flux) add(a);
  for (const a of result.surface.temp) add(a);
  for (const a of result.surface.recession) add(a);
  for (const a of result.surface.char) add(a);
  for (const a of result.surface.load) add(a);
  add(result.tps.t);
  for (const a of result.tps.temp) add(a);
  for (const a of result.tps.charFrac) add(a);
  add(result.tps.position);
  return Array.from(buffers);
}
