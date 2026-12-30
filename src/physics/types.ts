/**
 * Shared data contracts between physics core, Web Worker, zustand store and UI.
 * All physical quantities are SI (m, s, kg, K, W/m^2, Pa, J) and angles in radians,
 * except scenario/display fields explicitly suffixed with `Deg`.
 */

export type MaterialId = 'avcoat' | 'pica' | 'carbon-phenolic';
export type BuiltinPresetId = 'apollo-lunar' | 'leo-return' | 'skip-entry';
export type PresetId = BuiltinPresetId | 'custom';

export interface BankPoint {
  t: number; // s since entry interface
  bankDeg: number; // degrees
}

export interface Scenario {
  name: string;
  /** Built-in preset id, or 'custom' when edited away from a preset. */
  preset: PresetId;
  /** Built-in preset this scenario is based on (used by "Reset to preset"). */
  basePreset?: BuiltinPresetId;
  entry: {
    altitude: number; // m
    velocity: number; // m/s
    flightPathAngleDeg: number; // negative = descending
    latitudeDeg: number; // deg
    longitudeDeg: number; // deg
    headingDeg: number; // deg, 0 = north, 90 = east
    bankAngleDeg: number; // 0..180 deg lift tilt
    bankSchedule?: BankPoint[]; // optional piecewise-constant schedule, overrides bankAngleDeg
    angleOfAttackDeg: number; // trim angle of attack (deg)
  };
  vehicle: {
    mass: number; // kg
    noseRadius: number; // m (spherical-cap radius of heat shield)
    baseRadius: number; // m (<= 0.95 * noseRadius)
    ldRatio: number; // hypersonic L/D
    cdHypersonic: number; // ~1.45
    cdSubsonic: number; // ~0.95
  };
  tps: {
    material: MaterialId;
    ablatorThickness: number; // m
    insulationThickness: number; // m
    structureThickness: number; // m (0.012 in v1)
  };
  stopAltitude?: number; // m, default 10e3
  maxTime?: number; // s, default 1500
}

export type EventSeverity = 'info' | 'heat' | 'warn' | 'danger';

export interface SimEvent {
  type: string;
  label: string;
  t: number; // s
  value?: number;
  unit?: string;
  severity: EventSeverity;
}

/** Columnar scalar names (all Float64Array of length N). */
export interface ScalarSeries {
  t: Float64Array; // s
  altitude: Float64Array; // m
  radius: Float64Array; // m (geocentric)
  downrange: Float64Array; // m (great-circle surface distance)
  velocity: Float64Array; // m/s
  mach: Float64Array; // dimensionless
  gamma: Float64Array; // rad (flight-path angle)
  bank: Float64Array; // rad
  dynamicPressure: Float64Array; // Pa
  dragAccel: Float64Array; // m/s^2 (magnitude D/m)
  totalG: Float64Array; // dimensionless (|a_drag + a_lift| / g0)
  qConvStag: Float64Array; // W/m^2
  qRadStag: Float64Array; // W/m^2
  qTotalStag: Float64Array; // W/m^2
  heatLoadStag: Float64Array; // J/m^2 (integrated q_total,s)
  surfaceTemp: Float64Array; // K (stagnation node 0)
  backfaceTemp: Float64Array; // K (structure back face)
  recession: Float64Array; // m (stagnation)
  charDepth: Float64Array; // m
  remainingAblator: Float64Array; // m
  massLoss: Float64Array; // kg (integrated over shield cells)
  shockStandoff: Float64Array; // m
  density: Float64Array; // kg/m^3
  qLocalMax: Float64Array; // W/m^2 (hottest local cell flux)
}

export type ScalarKey = keyof ScalarSeries;

/** Instantaneous interpolated scalar values at playback time t. */
export type ScalarSample = { [K in ScalarKey]: number };

/** Surface snapshot fields, each length nTheta*nPhi, indexed by cell = ix*nPhi + iphi. */
export interface SurfaceSeries {
  t: Float64Array; // s (snapshot times)
  flux: Float32Array[]; // W/m^2 local total flux
  temp: Float32Array[]; // K local surface temperature
  recession: Float32Array[]; // m local recession
  char: Float32Array[]; // 0..1 local char fraction
  load: Float32Array[]; // J/m^2 integrated local heat load (converts to MJ/m^2 in UI)
}

/** Through-thickness TPS profiles at snapshot times. */
export interface TpsSeries {
  t: Float64Array; // s (snapshot times, aligned with surface.t)
  temp: Float32Array[]; // K at reference node positions
  charFrac: Float32Array[]; // 0..1 char fraction per node
  position: Float32Array; // m reference coordinates x_i in [0, d_total] from pristine outer surface
}

export interface SimPeaks {
  qTotal: number; // W/m^2 peak stagnation flux
  heatLoad: number; // J/m^2 max integrated stagnation heat load
  g: number; // dimensionless peak total load factor
  qDynamic: number; // Pa max dynamic pressure
  backfaceTemp: number; // K max back-face temperature
  recession: number; // m max stagnation recession
  massLoss: number; // kg final/max mass loss
}

export interface SimLimits {
  backfaceWarnK: number;
  backfaceLimitK: number;
  marginWarnFrac: number;
}

export interface SimulationResult {
  scenario: Scenario;
  meta: {
    duration: number; // s (last output time)
    outputStep: number; // s (0.2)
    surfaceStep: number; // s (1.0)
    nodes: number; // total TPS nodes
    nTheta: number;
    nPhi: number;
    nLayers: [number, number, number]; // [ablator, insulation, structure] node counts
  };
  scalars: ScalarSeries;
  /** Stagnation TPS ablation active at each scalar sample (0 or 1). */
  ablating: Uint8Array;
  surface: SurfaceSeries;
  tps: TpsSeries;
  events: SimEvent[];
  peaks: SimPeaks;
  limits: SimLimits;
  summary: {
    status: 'ok' | 'breached';
    wallMs: number;
  };
}
