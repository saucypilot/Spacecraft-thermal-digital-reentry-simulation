import { mjPerM2, radToDeg, toKm, toMm } from './units';
import { sanitizeScenario } from './presets';
import type { Scenario, SimulationResult } from './types';

export const SCENARIO_FILE_FORMAT = 'reentry.scenario/1';

export interface ScenarioFilePayload {
  format: typeof SCENARIO_FILE_FORMAT;
  scenario: Scenario;
}

/** Serialize scenario as versioned JSON (§5.9). */
export function serializeScenarioFile(scenario: Scenario): string {
  const payload: ScenarioFilePayload = {
    format: SCENARIO_FILE_FORMAT,
    scenario: sanitizeScenario(scenario),
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Parse scenario JSON produced by serializeScenarioFile (also tolerates a bare Scenario object),
 * validate and clamp all fields. Throws Error with a user-readable message on invalid input.
 */
export function parseScenarioFile(text: string): Scenario {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Scenario file is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Scenario file must contain a JSON object.');
  }
  const record = parsed as Record<string, unknown>;
  let rawScenario: unknown = record;
  if ('format' in record || 'scenario' in record) {
    if (record.format !== SCENARIO_FILE_FORMAT) {
      throw new Error(`Unsupported scenario format "${String(record.format)}" (expected ${SCENARIO_FILE_FORMAT}).`);
    }
    rawScenario = record.scenario;
  }
  if (!rawScenario || typeof rawScenario !== 'object') {
    throw new Error('Scenario JSON is missing the "scenario" object.');
  }
  const s = rawScenario as Partial<Scenario>;
  if (!s.entry || typeof s.entry !== 'object' || !s.vehicle || typeof s.vehicle !== 'object' || !s.tps || typeof s.tps !== 'object') {
    throw new Error('Scenario object must include entry, vehicle and tps sections.');
  }
  const requiredNumbers: number[] = [
    s.entry.altitude as number,
    s.entry.velocity as number,
    s.vehicle.mass as number,
    s.vehicle.noseRadius as number,
    s.vehicle.baseRadius as number,
  ];
  if (requiredNumbers.some((v) => typeof v !== 'number' || !Number.isFinite(v))) {
    throw new Error('Scenario contains missing or non-numeric required parameters.');
  }
  return sanitizeScenario(s as Scenario);
}

const CSV_COLUMNS = [
  't_s',
  'altitude_km',
  'velocity_m_s',
  'mach',
  'gamma_deg',
  'dynamic_pressure_pa',
  'q_conv_W_m2',
  'q_rad_W_m2',
  'q_total_W_m2',
  'heat_load_MJ_m2',
  'surface_temp_K',
  'backface_temp_K',
  'recession_mm',
  'remaining_ablator_mm',
  'mass_loss_kg',
  'load_factor_g',
  'shock_standoff_m',
] as const;

/**
 * Export scalar telemetry to CSV with 3 `#` metadata comment lines and rows every 0.2 s (§5.9).
 */
export function resultToCsv(result: SimulationResult): string {
  const sc = result.scenario;
  const s = result.scalars;
  const n = s.t.length;
  const lines: string[] = [
    `# REENTRY scenario: ${sc.name.replace(/[\r\n,]+/g, ' ')} (preset=${sc.preset}, material=${sc.tps.material}, ablator=${toMm(sc.tps.ablatorThickness).toFixed(1)} mm)`,
    '# Units as labeled per column (SI physics model; angles converted deg for gamma_deg; heat load MJ/m2)',
    '# Disclaimer: Reduced-order engineering correlations for visualization, education and trade studies - not certified CFD or flight-qualified thermal analysis.',
    CSV_COLUMNS.join(','),
  ];

  for (let i = 0; i < n; i++) {
    lines.push(
      [
        s.t[i].toFixed(1),
        toKm(s.altitude[i]).toFixed(4),
        s.velocity[i].toFixed(2),
        s.mach[i].toFixed(3),
        radToDeg(s.gamma[i]).toFixed(4),
        s.dynamicPressure[i].toFixed(2),
        s.qConvStag[i].toFixed(1),
        s.qRadStag[i].toFixed(1),
        s.qTotalStag[i].toFixed(1),
        mjPerM2(s.heatLoadStag[i]).toFixed(4),
        s.surfaceTemp[i].toFixed(2),
        s.backfaceTemp[i].toFixed(3),
        toMm(s.recession[i]).toFixed(5),
        toMm(s.remainingAblator[i]).toFixed(5),
        s.massLoss[i].toFixed(5),
        s.totalG[i].toFixed(4),
        s.shockStandoff[i].toFixed(4),
      ].join(','),
    );
  }
  return lines.join('\n') + '\n';
}
