import {
  BACKFACE_LIMIT_K,
  BACKFACE_WARN_K,
  MARGIN_WARN_FRAC,
} from './constants';
import type { ScalarSeries, SimEvent, SimulationResult } from './types';

export interface EventDetectionInput {
  scalars: ScalarSeries;
  ablatorThickness: number;
  ablating: Uint8Array | boolean[]; // per scalar sample: ablation active at t[k]
}

function argmax(arr: Float64Array): number {
  let bestIdx = 0;
  let bestVal = arr[0];
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] > bestVal) {
      bestVal = arr[i];
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * Build the mission event timeline in non-decreasing time order (§4.7).
 */
export function detectEvents(input: EventDetectionInput): SimEvent[] {
  const { scalars, ablatorThickness, ablating } = input;
  const n = scalars.t.length;
  const events: SimEvent[] = [];
  if (n === 0) return events;

  events.push({
    type: 'entry-interface',
    label: 'Entry interface',
    t: scalars.t[0],
    value: scalars.altitude[0] / 1000,
    unit: 'km',
    severity: 'info',
  });

  const iHeat = argmax(scalars.qTotalStag);
  events.push({
    type: 'peak-heating',
    label: 'Peak heating',
    t: scalars.t[iHeat],
    value: scalars.qTotalStag[iHeat] / 1e6,
    unit: 'MW/m²',
    severity: 'heat',
  });

  const iG = argmax(scalars.totalG);
  events.push({
    type: 'peak-deceleration',
    label: 'Peak deceleration',
    t: scalars.t[iG],
    value: scalars.totalG[iG],
    unit: 'g',
    severity: 'info',
  });

  const iQ = argmax(scalars.dynamicPressure);
  events.push({
    type: 'max-dynamic-pressure',
    label: 'Max dynamic pressure',
    t: scalars.t[iQ],
    value: scalars.dynamicPressure[iQ] / 1e3,
    unit: 'kPa',
    severity: 'info',
  });

  let ablationSeen = false;
  let bfWarnSeen = false;
  let bfLimitSeen = false;
  let marginWarnSeen = false;
  let breachSeen = false;

  for (let i = 0; i < n; i++) {
    const t = scalars.t[i];
    if (!ablationSeen && ablating[i]) {
      ablationSeen = true;
      events.push({
        type: 'ablation-onset',
        label: 'Ablation onset',
        t,
        value: scalars.surfaceTemp[i],
        unit: 'K',
        severity: 'warn',
      });
    }
    if (!bfWarnSeen && scalars.backfaceTemp[i] >= BACKFACE_WARN_K) {
      bfWarnSeen = true;
      events.push({
        type: 'backface-warning',
        label: 'Back-face warning (450 K)',
        t,
        value: scalars.backfaceTemp[i],
        unit: 'K',
        severity: 'warn',
      });
    }
    if (!bfLimitSeen && scalars.backfaceTemp[i] >= BACKFACE_LIMIT_K) {
      bfLimitSeen = true;
      events.push({
        type: 'backface-limit',
        label: 'Back-face limit reached (500 K)',
        t,
        value: scalars.backfaceTemp[i],
        unit: 'K',
        severity: 'danger',
      });
    }
    const remainingFrac = ablatorThickness > 0 ? scalars.remainingAblator[i] / ablatorThickness : 0;
    if (!marginWarnSeen && remainingFrac <= MARGIN_WARN_FRAC && remainingFrac > 0) {
      marginWarnSeen = true;
      events.push({
        type: 'margin-warning',
        label: 'Ablator margin low (≤25%)',
        t,
        value: remainingFrac * 100,
        unit: '%',
        severity: 'warn',
      });
    }
    if (!breachSeen && remainingFrac <= 0) {
      breachSeen = true;
      events.push({
        type: 'shield-breach',
        label: 'Heat shield breached',
        t,
        value: scalars.recession[i] * 1000,
        unit: 'mm',
        severity: 'danger',
      });
    }
  }

  const last = n - 1;
  events.push({
    type: 'drogue-deploy',
    label: 'Drogue deploy',
    t: scalars.t[last],
    value: scalars.altitude[last] / 1000,
    unit: 'km',
    severity: 'info',
  });

  events.sort((a, b) => a.t - b.t);
  return events;
}

/** Whether a result breached design limits (back-face >= 500 K or ablator remaining <= 0). */
export function resultBreached(scalars: ScalarSeries): boolean {
  for (let i = 0; i < scalars.t.length; i++) {
    if (scalars.backfaceTemp[i] >= BACKFACE_LIMIT_K || scalars.remainingAblator[i] <= 0) return true;
  }
  return false;
}

/** Compute peak summary values from scalar series. */
export function computePeaks(scalars: ScalarSeries): SimulationResult['peaks'] {
  const n = scalars.t.length;
  let qTotal = 0;
  let heatLoad = 0;
  let g = 0;
  let qDynamic = 0;
  let backfaceTemp = scalars.backfaceTemp[0] ?? 0;
  let recession = 0;
  let massLoss = 0;
  for (let i = 0; i < n; i++) {
    if (scalars.qTotalStag[i] > qTotal) qTotal = scalars.qTotalStag[i];
    if (scalars.heatLoadStag[i] > heatLoad) heatLoad = scalars.heatLoadStag[i];
    if (scalars.totalG[i] > g) g = scalars.totalG[i];
    if (scalars.dynamicPressure[i] > qDynamic) qDynamic = scalars.dynamicPressure[i];
    if (scalars.backfaceTemp[i] > backfaceTemp) backfaceTemp = scalars.backfaceTemp[i];
    if (scalars.recession[i] > recession) recession = scalars.recession[i];
    if (scalars.massLoss[i] > massLoss) massLoss = scalars.massLoss[i];
  }
  return { qTotal, heatLoad, g, qDynamic, backfaceTemp, recession, massLoss };
}
