import {
  DEFAULT_STRUCTURE_THICKNESS,
  MATERIALS,
} from './constants';
import type { BuiltinPresetId, MaterialId, Scenario } from './types';
import { clamp } from './units';

export const BUILTIN_PRESET_IDS: readonly BuiltinPresetId[] = [
  'apollo-lunar',
  'leo-return',
  'skip-entry',
];

export const PRESET_LABELS: Record<BuiltinPresetId, string> = {
  'apollo-lunar': 'Apollo lunar return',
  'leo-return': 'LEO station return',
  'skip-entry': 'Lifting skip entry',
};

/** Base template for each preset (fresh clones are handed out via createPreset). */
const PRESET_TEMPLATES: Record<BuiltinPresetId, Scenario> = {
  'apollo-lunar': {
    name: 'Apollo lunar return',
    preset: 'apollo-lunar',
    basePreset: 'apollo-lunar',
    entry: {
      altitude: 120_000,
      velocity: 11_000,
      flightPathAngleDeg: -6.2,
      latitudeDeg: 15,
      longitudeDeg: -155,
      headingDeg: 55,
      bankAngleDeg: 60,
      angleOfAttackDeg: 8,
    },
    vehicle: {
      mass: 5400,
      noseRadius: 4.69,
      baseRadius: 1.95,
      ldRatio: 0.35,
      cdHypersonic: 1.45,
      cdSubsonic: 0.95,
    },
    tps: {
      material: 'avcoat',
      ablatorThickness: 0.03,
      insulationThickness: 0.01,
      structureThickness: DEFAULT_STRUCTURE_THICKNESS,
    },
    stopAltitude: 10_000,
    maxTime: 1500,
  },
  'leo-return': {
    name: 'LEO station return',
    preset: 'leo-return',
    basePreset: 'leo-return',
    entry: {
      altitude: 120_000,
      velocity: 7_600,
      flightPathAngleDeg: -0.55,
      latitudeDeg: 5,
      longitudeDeg: -120,
      headingDeg: 70,
      bankAngleDeg: 0,
      angleOfAttackDeg: 3,
    },
    vehicle: {
      mass: 8000,
      noseRadius: 4.0,
      baseRadius: 1.8,
      ldRatio: 0.25,
      cdHypersonic: 1.45,
      cdSubsonic: 0.95,
    },
    tps: {
      material: 'avcoat',
      ablatorThickness: 0.025,
      insulationThickness: 0.01,
      structureThickness: DEFAULT_STRUCTURE_THICKNESS,
    },
    stopAltitude: 10_000,
    maxTime: 1500,
  },
  'skip-entry': {
    name: 'Lifting skip entry',
    preset: 'skip-entry',
    basePreset: 'skip-entry',
    entry: {
      altitude: 122_000,
      velocity: 11_000,
      flightPathAngleDeg: -5.55,
      latitudeDeg: 20,
      longitudeDeg: -165,
      headingDeg: 60,
      bankAngleDeg: 0,
      bankSchedule: [
        { t: 0, bankDeg: 70 },
        { t: 23, bankDeg: 5 },
        { t: 42, bankDeg: 85 },
      ],
      angleOfAttackDeg: 8,
    },
    vehicle: {
      mass: 5500,
      noseRadius: 4.2,
      baseRadius: 1.85,
      ldRatio: 0.4,
      cdHypersonic: 1.45,
      cdSubsonic: 0.95,
    },
    tps: {
      material: 'avcoat',
      ablatorThickness: 0.034,
      insulationThickness: 0.01,
      structureThickness: DEFAULT_STRUCTURE_THICKNESS,
    },
    stopAltitude: 10_000,
    maxTime: 1500,
  },
};

export function isBuiltinPresetId(value: unknown): value is BuiltinPresetId {
  return typeof value === 'string' && (BUILTIN_PRESET_IDS as readonly string[]).includes(value);
}

export function isMaterialId(value: unknown): value is MaterialId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(MATERIALS, value);
}

/** Deep clone a scenario so callers can edit freely. */
export function cloneScenario(s: Scenario): Scenario {
  return {
    ...s,
    entry: {
      ...s.entry,
      bankSchedule: s.entry.bankSchedule?.map((p) => ({ ...p })),
    },
    vehicle: { ...s.vehicle },
    tps: { ...s.tps },
  };
}

/** Return a fresh copy of a built-in preset scenario. */
export function createPreset(id: BuiltinPresetId): Scenario {
  return cloneScenario(PRESET_TEMPLATES[id]);
}

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * Validate and clamp an arbitrary scenario (drawer draft or loaded JSON) into safe physical bounds.
 * Preserves bank schedule when provided (sorted by time, values clamped 0..180 deg).
 */
export function sanitizeScenario(input: Scenario): Scenario {
  const presetId: Scenario['preset'] = isBuiltinPresetId(input.preset) ? input.preset : 'custom';
  const ref = createPreset(isBuiltinPresetId(input.basePreset) ? input.basePreset : 'apollo-lunar');

  const noseRadius = clamp(num(input.vehicle?.noseRadius, ref.vehicle.noseRadius), 1.0, 12.0);
  const maxBase = 0.95 * noseRadius;
  const baseRadius = clamp(num(input.vehicle?.baseRadius, ref.vehicle.baseRadius), 0.5, maxBase);
  const material: MaterialId = isMaterialId(input.tps?.material) ? input.tps.material : 'avcoat';

  const scheduleRaw = input.entry?.bankSchedule;
  let bankSchedule: Scenario['entry']['bankSchedule'];
  if (Array.isArray(scheduleRaw) && scheduleRaw.length > 0) {
    bankSchedule = scheduleRaw
      .filter((p) => p && Number.isFinite(p.t) && Number.isFinite(p.bankDeg))
      .map((p) => ({ t: Math.max(0, p.t), bankDeg: clamp(p.bankDeg, 0, 180) }))
      .sort((a, b) => a.t - b.t);
    if (bankSchedule.length === 0) bankSchedule = undefined;
  }

  return {
    name: typeof input.name === 'string' && input.name.trim() ? input.name.trim() : ref.name,
    preset: presetId,
    basePreset: isBuiltinPresetId(input.basePreset)
      ? input.basePreset
      : isBuiltinPresetId(input.preset)
        ? input.preset
        : ref.basePreset,
    entry: {
      altitude: clamp(num(input.entry?.altitude, ref.entry.altitude), 40_000, 160_000),
      velocity: clamp(num(input.entry?.velocity, ref.entry.velocity), 3_000, 13_500),
      flightPathAngleDeg: clamp(num(input.entry?.flightPathAngleDeg, ref.entry.flightPathAngleDeg), -30, -0.2),
      latitudeDeg: clamp(num(input.entry?.latitudeDeg, ref.entry.latitudeDeg), -75, 75),
      longitudeDeg: clamp(num(input.entry?.longitudeDeg, ref.entry.longitudeDeg), -180, 180),
      headingDeg: ((num(input.entry?.headingDeg, ref.entry.headingDeg) % 360) + 360) % 360,
      bankAngleDeg: clamp(num(input.entry?.bankAngleDeg, ref.entry.bankAngleDeg), 0, 180),
      bankSchedule,
      angleOfAttackDeg: clamp(num(input.entry?.angleOfAttackDeg, ref.entry.angleOfAttackDeg), 0, 25),
    },
    vehicle: {
      mass: clamp(num(input.vehicle?.mass, ref.vehicle.mass), 1_000, 25_000),
      noseRadius,
      baseRadius,
      ldRatio: clamp(num(input.vehicle?.ldRatio, ref.vehicle.ldRatio), 0, 0.8),
      cdHypersonic: clamp(num(input.vehicle?.cdHypersonic, ref.vehicle.cdHypersonic), 0.8, 2.5),
      cdSubsonic: clamp(num(input.vehicle?.cdSubsonic, ref.vehicle.cdSubsonic), 0.3, 1.8),
    },
    tps: {
      material,
      ablatorThickness: clamp(num(input.tps?.ablatorThickness, MATERIALS[material].defaultThickness), 0.005, 0.1),
      insulationThickness: clamp(num(input.tps?.insulationThickness, ref.tps.insulationThickness), 0.002, 0.05),
      structureThickness: clamp(num(input.tps?.structureThickness, DEFAULT_STRUCTURE_THICKNESS), 0.002, 0.04),
    },
    stopAltitude: clamp(num(input.stopAltitude, 10_000), 0, 30_000),
    maxTime: clamp(num(input.maxTime, 1500), 100, 3000),
  };
}
