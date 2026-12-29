import {
  BILLIG_EXP_COEF,
  BILLIG_K_SPHERE,
  G0,
} from './constants';
import type { Scenario } from './types';
import { clamp, degToRad, smoothstep } from './units';

/** Heat-shield spherical-cap half-angle θ_c = asin(baseRadius / noseRadius) (rad). */
export function capHalfAngle(noseRadius: number, baseRadius: number): number {
  return Math.asin(clamp(baseRadius / Math.max(noseRadius, 1e-6), 0, 1));
}

/** Reference planform area S = π * baseRadius^2 (m^2). */
export function referenceArea(baseRadius: number): number {
  return Math.PI * baseRadius * baseRadius;
}

/** Spherical-cap heat-shield area A = 2π * Rn^2 * (1 - cos θ_c) (m^2). */
export function heatShieldArea(noseRadius: number, baseRadius: number): number {
  const thetaC = capHalfAngle(noseRadius, baseRadius);
  return 2 * Math.PI * noseRadius * noseRadius * (1 - Math.cos(thetaC));
}

/** Mach-dependent drag coefficient CD(M) = cdSub + (cdHyp - cdSub) * smoothstep(0.8, 5.0, M). */
export function dragCoefficient(mach: number, cdHypersonic: number, cdSubsonic: number): number {
  return cdSubsonic + (cdHypersonic - cdSubsonic) * smoothstep(0.8, 5.0, mach);
}

/**
 * Bank angle in radians at mission time t.
 * With a bank schedule, piecewise-constant in time (last point with point.t <= t,
 * first point's value before the first scheduled time); otherwise constant bankAngleDeg.
 */
export function bankAngleRadAt(entry: Scenario['entry'], t: number): number {
  const schedule = entry.bankSchedule;
  if (schedule && schedule.length > 0) {
    let deg = schedule[0].bankDeg;
    for (let i = 0; i < schedule.length; i++) {
      if (t >= schedule[i].t) deg = schedule[i].bankDeg;
      else break;
    }
    return degToRad(clamp(deg, 0, 180));
  }
  return degToRad(clamp(entry.bankAngleDeg, 0, 180));
}

/** Billig (1967) sphere shock standoff Δ = 0.143 * exp(3.24 / M^2) * Rn (m). */
export function shockStandoff(mach: number, noseRadius: number): number {
  const mEff = Math.max(mach, 1); // correlation is supersonic/hypersonic; clamp avoids exp overflow
  return BILLIG_K_SPHERE * Math.exp(BILLIG_EXP_COEF / (mEff * mEff)) * noseRadius;
}

export interface AeroState {
  cd: number;
  qDynamic: number; // Pa
  drag: number; // N
  lift: number; // N
  dragAccel: number; // m/s^2
  liftAccel: number; // m/s^2
  totalG: number; // dimensionless sensed aerodynamic load |a_D + a_L|/g0
}

export function aerodynamicState(
  density: number,
  velocity: number,
  mach: number,
  scenario: Scenario,
): AeroState {
  const { vehicle } = scenario;
  const sRef = referenceArea(vehicle.baseRadius);
  const qDynamic = 0.5 * density * velocity * velocity;
  const cd = dragCoefficient(mach, vehicle.cdHypersonic, vehicle.cdSubsonic);
  const drag = qDynamic * sRef * cd;
  const lift = drag * vehicle.ldRatio;
  const dragAccel = drag / vehicle.mass;
  const liftAccel = lift / vehicle.mass;
  // a_drag along -v̂ and a_lift perpendicular to v̂ (in bank plane) -> magnitude sqrt(a_D^2 + a_L^2)
  const totalG = Math.hypot(dragAccel, liftAccel) / G0;
  return { cd, qDynamic, drag, lift, dragAccel, liftAccel, totalG };
}
