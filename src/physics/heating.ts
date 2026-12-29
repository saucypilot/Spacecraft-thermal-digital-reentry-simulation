import { atmosphere, dynamicViscosity } from './atmosphere';
import { capHalfAngle, heatShieldArea } from './aero';
import {
  C_RAD,
  K_SUTTON_GRAVES,
  N_PHI,
  N_THETA,
  RAD_A,
  RAD_B,
  RAD_C,
  RAD_CAL,
  RE_EDGE_DENSITY_FACTOR,
  SIGMA_SB,
  TPS_INITIAL_TEMP,
  TURB_AUGMENT_MAX,
  TURB_RE_LOG_END,
  TURB_RE_LOG_START,
} from './constants';
import { clamp, smoothstep } from './units';

/** Reynolds number using boundary-layer-edge density ≈ 1.2 * freestream and L = 2*baseRadius. */
export function reynoldsNumber(rho: number, velocity: number, baseRadius: number, viscosity: number): number {
  const lRef = 2 * baseRadius;
  const mu = Math.max(viscosity, 1e-12);
  return (RE_EDGE_DENSITY_FACTOR * Math.max(rho, 0) * Math.max(velocity, 0) * lRef) / mu;
}

/** Turbulent augmentation factor 1 + 0.6 * smoothstep(5.0, 6.5, log10(Re_L)). */
export function turbulentFactor(rho: number, velocity: number, baseRadius: number, viscosity?: number): number {
  const mu = viscosity ?? dynamicViscosity(220);
  const re = reynoldsNumber(rho, velocity, baseRadius, mu);
  const logRe = re > 0 ? Math.log10(re) : 0;
  return 1 + TURB_AUGMENT_MAX * smoothstep(TURB_RE_LOG_START, TURB_RE_LOG_END, logRe);
}

/** Convenience: viscosity estimated from altitude's free-stream temperature for HUD badge use. */
export function turbulentFactorAtAltitude(
  rho: number,
  velocity: number,
  altitudeM: number,
  baseRadius: number,
): number {
  const { viscosity } = atmosphere(altitudeM);
  return turbulentFactor(rho, velocity, baseRadius, viscosity);
}

/** Base (unaugmented) Sutton-Graves convective stagnation heating, W/m^2. */
export function suttonGravesBase(rho: number, velocity: number, noseRadius: number): number {
  if (rho <= 0 || velocity <= 0 || noseRadius <= 0) return 0;
  return K_SUTTON_GRAVES * Math.sqrt(rho / noseRadius) * velocity ** 3;
}

export interface StagnationHeating {
  qConv: number; // W/m^2 (includes turbulent augmentation)
  qRad: number; // W/m^2 (after negligible-flux cutoff)
  qTotal: number; // W/m^2
  fTurb: number; // turbulent augmentation factor
}

/** Stagnation-point convective (Sutton-Graves + turbulent factor) and calibrated radiative heating. */
export function stagnationHeating(
  rho: number,
  velocity: number,
  noseRadius: number,
  baseRadius: number,
  viscosity: number,
): StagnationHeating {
  const qConvBase = suttonGravesBase(rho, velocity, noseRadius);
  const fTurb = turbulentFactor(rho, velocity, baseRadius, viscosity);
  const qConv = qConvBase * fTurb;
  const qRad = radiativeStagnation(rho, velocity, noseRadius, qConvBase);
  return { qConv, qRad, qTotal: qConv + qRad, fTurb };
}

/** Calibrated power-law radiative heating with <1% of convective and V<3 km/s cutoffs (§4.4). */
export function radiativeStagnation(
  rho: number,
  velocity: number,
  noseRadius: number,
  qConvBase?: number,
): number {
  if (rho <= 0 || velocity < RAD_CAL.minVelocity || noseRadius <= 0) return 0;
  const qRad = C_RAD * noseRadius ** RAD_A * rho ** RAD_B * velocity ** RAD_C;
  const refConv = qConvBase ?? suttonGravesBase(rho, velocity, noseRadius);
  if (qRad < RAD_CAL.minRatio * refConv) return 0;
  return qRad;
}

/** Shoulder heating shaping factor f_edge = 1 + 0.25 * exp(-((u-0.93)/0.07)^2). */
export function shoulderFactor(u: number): number {
  const d = (u - 0.93) / 0.07;
  return 1 + 0.25 * Math.exp(-d * d);
}

/** Unnormalized convective shape at (u, phi) for angle of attack alphaRad. */
function convectiveShape(u: number, phi: number, alphaRad: number, thetaC: number): number {
  const theta = u * thetaC;
  const c = clamp(
    Math.cos(alphaRad) * Math.cos(theta) + Math.sin(alphaRad) * Math.sin(theta) * Math.cos(phi),
    0,
    1,
  );
  return c ** 1.25 * shoulderFactor(u); // (c^2)^0.625 = c^1.25 for c >= 0
}

/**
 * Precomputed spherical-cap surface grid and normalization constants.
 * Cell index = ix * nPhi + iphi; u = (ix + 0.5)/nTheta; phi = iphi * 2π/nPhi (phi = 0 windward).
 * Ring band areas cos(theta_lo) - cos(theta_hi) are exact -> sum(cellArea) == shield area, and dA ∝ sinθ.
 */
export interface SurfaceGrid {
  nTheta: number;
  nPhi: number;
  cellCount: number;
  thetaC: number; // rad
  u: Float64Array; // nTheta
  theta: Float64Array; // nTheta (rad)
  cosTheta: Float64Array; // nTheta
  sinTheta: Float64Array; // nTheta
  phi: Float64Array; // nPhi (rad)
  cosPhi: Float64Array; // nPhi
  sinPhi: Float64Array; // nPhi
  cellArea: Float64Array; // m^2 per cell (length cellCount)
  totalArea: number; // m^2
  fMaxNorm: number; // 1 / max(f_conv at alpha=0) so max cell q_conv == q_conv,s at alpha=0
}

export function createSurfaceGrid(
  noseRadius: number,
  baseRadius: number,
  nTheta: number = N_THETA,
  nPhi: number = N_PHI,
): SurfaceGrid {
  const thetaC = capHalfAngle(noseRadius, baseRadius);
  const cellCount = nTheta * nPhi;
  const u = new Float64Array(nTheta);
  const theta = new Float64Array(nTheta);
  const cosTheta = new Float64Array(nTheta);
  const sinTheta = new Float64Array(nTheta);
  const phi = new Float64Array(nPhi);
  const cosPhi = new Float64Array(nPhi);
  const sinPhi = new Float64Array(nPhi);
  const cellArea = new Float64Array(cellCount);

  for (let ix = 0; ix < nTheta; ix++) {
    u[ix] = (ix + 0.5) / nTheta;
    theta[ix] = u[ix] * thetaC;
    cosTheta[ix] = Math.cos(theta[ix]);
    sinTheta[ix] = Math.sin(theta[ix]);
    const cosLo = Math.cos((ix / nTheta) * thetaC);
    const cosHi = Math.cos(((ix + 1) / nTheta) * thetaC);
    const bandArea = 2 * Math.PI * noseRadius * noseRadius * (cosLo - cosHi);
    for (let ip = 0; ip < nPhi; ip++) {
      cellArea[ix * nPhi + ip] = bandArea / nPhi;
    }
  }
  for (let ip = 0; ip < nPhi; ip++) {
    phi[ip] = (ip * 2 * Math.PI) / nPhi;
    cosPhi[ip] = Math.cos(phi[ip]);
    sinPhi[ip] = Math.sin(phi[ip]);
  }

  // Normalize convective field so max cell flux equals stagnation q_conv,s at alpha = 0 (§4.5).
  let fMaxAlpha0 = 0;
  for (let ix = 0; ix < nTheta; ix++) {
    const f = convectiveShape(u[ix], 0, 0, thetaC);
    if (f > fMaxAlpha0) fMaxAlpha0 = f;
  }

  return {
    nTheta,
    nPhi,
    cellCount,
    thetaC,
    u,
    theta,
    cosTheta,
    sinTheta,
    phi,
    cosPhi,
    sinPhi,
    cellArea,
    totalArea: heatShieldArea(noseRadius, baseRadius),
    fMaxNorm: fMaxAlpha0 > 0 ? 1 / fMaxAlpha0 : 1,
  };
}

export interface SurfaceFluxResult {
  qConv: Float32Array; // W/m^2 per cell
  qRad: Float32Array; // W/m^2 per cell
  qTotal: Float32Array; // W/m^2 per cell
  qLocalMax: number; // W/m^2
  maxCellIndex: number;
}

/**
 * Distributed heat flux over the heat shield (§4.5):
 * - local incidence cosine c = cosα cosθ + sinα sinθ cosφ (clamped to [0,1])
 * - convective: q_conv,s * fMaxNorm * c^1.25 * f_edge(u)
 * - radiative:  q_rad,s * c^0.5
 * Writes into provided arrays when given (zero-allocation reuse).
 */
export function computeSurfaceFlux(
  grid: SurfaceGrid,
  qConvStag: number,
  qRadStag: number,
  alphaRad: number,
  out?: Partial<SurfaceFluxResult>,
): SurfaceFluxResult {
  const n = grid.cellCount;
  const qConv = out?.qConv && out.qConv.length === n ? out.qConv : new Float32Array(n);
  const qRad = out?.qRad && out.qRad.length === n ? out.qRad : new Float32Array(n);
  const qTotal = out?.qTotal && out.qTotal.length === n ? out.qTotal : new Float32Array(n);

  const cosA = Math.cos(alphaRad);
  const sinA = Math.sin(alphaRad);
  const convScale = qConvStag * grid.fMaxNorm;
  const sqrtRadScale = qRadStag > 0 ? qRadStag : 0;

  let qLocalMax = 0;
  let maxCellIndex = 0;

  for (let ix = 0; ix < grid.nTheta; ix++) {
    const u = grid.u[ix];
    const cTheta = grid.cosTheta[ix];
    const sTheta = grid.sinTheta[ix];
    const edge = shoulderFactor(u);
    const baseConv = convScale * edge;
    const rowOffset = ix * grid.nPhi;

    for (let ip = 0; ip < grid.nPhi; ip++) {
      const c = clamp(cosA * cTheta + sinA * sTheta * grid.cosPhi[ip], 0, 1);
      // c^1.25 = c * (c^0.5)^0.5 via sqrt avoids slow Math.pow in the 720-cell loop
      const sqrtC = Math.sqrt(c);
      const qc = baseConv * (c * Math.sqrt(sqrtC));
      const qr = sqrtRadScale * sqrtC;
      const idx = rowOffset + ip;
      qConv[idx] = qc;
      qRad[idx] = qr;
      const qt = qc + qr;
      qTotal[idx] = qt;
      if (qt > qLocalMax) {
        qLocalMax = qt;
        maxCellIndex = idx;
      }
    }
  }

  return { qConv, qRad, qTotal, qLocalMax, maxCellIndex };
}

/** Blackbody equilibrium temperature at flux q (W/m^2) clamped to [floorK, tAblate]. */
export function equilibriumSurfaceTemp(q: number, emissivity: number, tAblate: number, floorK = TPS_INITIAL_TEMP): number {
  const invRad = 1 / (emissivity * SIGMA_SB);
  if (q <= floorK ** 4 / invRad) return floorK;
  const t = Math.sqrt(Math.sqrt(q * invRad));
  return t > tAblate ? tAblate : t;
}

/** Radiative loss flux εσT^4 (W/m^2). */
export function radiativeLoss(tempK: number, emissivity: number): number {
  return emissivity * SIGMA_SB * tempK ** 4;
}
