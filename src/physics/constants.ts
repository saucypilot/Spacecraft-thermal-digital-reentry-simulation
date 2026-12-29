import type { MaterialId } from './types';

/**
 * Physical, atmospheric, aerothermodynamic and TPS constants (SI units throughout).
 * Every empirical coefficient is centralized here with its unit and source/assumption.
 */

export const G0 = 9.80665; // standard gravity (m/s^2)
export const R_EARTH = 6_371_000; // mean Earth radius (m)
export const MU_EARTH = 3.986004418e14; // Earth gravitational parameter (m^3/s^2)
export const R_AIR = 287.05287; // specific gas constant for dry air (J/(kg*K))
export const GAMMA_AIR = 1.4; // ratio of specific heats for air (dimensionless)
export const SIGMA_SB = 5.670374419e-8; // Stefan-Boltzmann constant (W/(m^2*K^4))
export const R0_US76 = 6_356_766; // US76 geopotential reference radius (m)

/** Sutton-Graves stagnation convective heating coefficient for Earth air (SI: q [W/m^2]). */
export const K_SUTTON_GRAVES = 1.7415e-4;

/**
 * Radiative heating power-law exponents (Tauber-Sutton-inspired engineering form):
 * q_rad = C_RAD * Rn^RAD_A * rho^RAD_B * V^RAD_C.
 */
export const RAD_A = 1.0;
export const RAD_B = 1.22;
export const RAD_C = 8.5;

/** Reference point used to calibrate C_RAD (§4.4). */
export const RAD_CAL = {
  noseRadius: 4.69, // m
  density: 2.0e-4, // kg/m^3
  velocity: 11_000, // m/s
  ratio: 0.2, // q_rad / q_conv target at the reference point
  minRatio: 0.01, // below 1% of convective flux radiative heating is set to zero
  minVelocity: 3_000, // m/s; below 3 km/s radiative heating is forced to zero
} as const;

/** Calibration constant derived analytically so q_rad = ratio * q_conv at RAD_CAL. */
export function calibrateRadiativeConstant(): number {
  const qConv = K_SUTTON_GRAVES * Math.sqrt(RAD_CAL.density / RAD_CAL.noseRadius) * RAD_CAL.velocity ** 3;
  const target = RAD_CAL.ratio * qConv;
  const shape =
    RAD_CAL.noseRadius ** RAD_A * RAD_CAL.density ** RAD_B * RAD_CAL.velocity ** RAD_C;
  return target / shape;
}

export const C_RAD = calibrateRadiativeConstant(); // ≈ 9.349596e-26 (SI)

/** Turbulent augmentation factor (engineering tuning, §4.4). */
export const TURB_RE_LOG_START = 5.0; // log10(Re_L) where transition begins
export const TURB_RE_LOG_END = 6.5; // log10(Re_L) where full augmentation is reached
export const TURB_AUGMENT_MAX = 0.6; // +60% maximum convective augmentation
export const RE_EDGE_DENSITY_FACTOR = 1.2; // boundary-layer-edge density ≈ 1.2 * freestream density

/** Shock standoff correlation: Billig (1967) sphere Δ = k * exp(3.24 / M^2) * Rn. */
export const BILLIG_K_SPHERE = 0.143;
export const BILLIG_EXP_COEF = 3.24;

/** Simulation stepping and surface grid resolution (§3.4, §4.3). */
export const RK4_DT = 0.1; // s (trajectory integration step)
export const OUTPUT_STEP = 0.2; // s (scalar output interval)
export const SURFACE_STEP = 1.0; // s (surface/TPS snapshot interval)
export const DEFAULT_STOP_ALTITUDE = 10_000; // m
export const DEFAULT_MAX_TIME = 1500; // s
export const MIN_TERMINAL_VELOCITY = 180; // m/s (§4.3 termination condition)
export const ENTRY_INTERFACE_ALTITUDE = 120_000; // m (nominal, informational)
export const TURBULENT_LOG10RE_MARK = 5.0; // HUD badge reference

export const N_THETA = 20; // surface rings from stagnation to shoulder
export const N_PHI = 36; // azimuthal cells per ring

/** TPS layer discretization (§4.6). */
export const ABLATOR_NODES = 24;
export const INSULATION_NODES = 8;
export const STRUCTURE_NODES = 5;
export const TPS_NODES = ABLATOR_NODES + INSULATION_NODES + STRUCTURE_NODES; // 37
export const TPS_INITIAL_TEMP = 300; // K
export const CHAR_DEPTH_SOFT_WIDTH = 0.002; // m (2 mm soft char front for visualization)
export const DEFAULT_STRUCTURE_THICKNESS = 0.012; // m (12 mm aluminium)

/** Fixed v1 design limits (§4.6). */
export const BACKFACE_WARN_K = 450;
export const BACKFACE_LIMIT_K = 500;
export const MARGIN_WARN_FRAC = 0.25;

export interface MaterialProps {
  id: MaterialId;
  label: string;
  shortLabel: string;
  rho: number; // kg/m^3
  k: number; // W/(m*K)
  cp: number; // J/(kg*K)
  emissivity: number; // dimensionless
  tAblate: number; // K (ablation clamp temperature)
  hEff: number; // J/kg (effective heat of ablation)
  defaultThickness: number; // m
}

/**
 * Representative literature-scale transport properties with calibrated effective surface ablation
 * clamp temperatures (not certified allowables).
 *
 * Calibration note (Phase 2): PLAN §4.6 initially listed carbon-sublimation-scale ceilings
 * (3000 / 3300 / 3500 K). Under pure radiative-equilibrium clamping, epsilon*sigma*T^4 at 3000 K with
 * eps=0.9 is ~4.13 MW/m^2 — above LEO's entire 0.3-1.5 MW/m^2 peak-flux envelope and near Apollo's,
 * so recession would be identically 0 on nominal missions (violating §4.8 recession > 0).
 * Effective charring-ablation surface temperatures below produce εσT^4 radiative balances of:
 *   PICA (1700 K): ~0.42 MW/m², Avcoat (1800 K): ~0.54 MW/m², carbon-phenolic (2250 K): ~1.39 MW/m².
 * The §4.6 clamp equation and all limits/tests (T_s <= tAblate, char, hEff, k, rho, cp, eps) are unchanged.
 */
export const MATERIALS: Record<MaterialId, MaterialProps> = {
  avcoat: {
    id: 'avcoat',
    label: 'Avcoat-like charring ablator',
    shortLabel: 'Avcoat',
    rho: 560,
    k: 0.26,
    cp: 1600,
    emissivity: 0.9,
    tAblate: 1800,
    hEff: 25e6,
    defaultThickness: 0.03,
  },
  pica: {
    id: 'pica',
    label: 'PICA-like low-density ablator',
    shortLabel: 'PICA',
    rho: 270,
    k: 0.06,
    cp: 1500,
    emissivity: 0.9,
    tAblate: 1700,
    hEff: 28e6,
    defaultThickness: 0.05,
  },
  'carbon-phenolic': {
    id: 'carbon-phenolic',
    label: 'Carbon-phenolic',
    shortLabel: 'C-Phenolic',
    rho: 1450,
    k: 0.55,
    cp: 1300,
    emissivity: 0.85,
    tAblate: 2250,
    hEff: 35e6,
    defaultThickness: 0.024,
  },
};

export interface LayerThermalProps {
  rho: number; // kg/m^3
  k: number; // W/(m*K)
  cp: number; // J/(kg*K)
  emissivity: number;
}

export const INSULATION_PROPS: LayerThermalProps = {
  rho: 140,
  k: 0.05,
  cp: 1100,
  emissivity: 0.85,
};

export const STRUCTURE_PROPS: LayerThermalProps = {
  rho: 2700,
  k: 160,
  cp: 900,
  emissivity: 0.85,
};

/** Char layer properties derived from virgin ablator (§4.6). */
export const CHAR_K_FACTOR = 1.6; // k_char = 1.6 * k_ablator
export const CHAR_RHOC_FACTOR = 0.6; // (rho*cp)_char = 0.6 * (rho*cp)_ablator
