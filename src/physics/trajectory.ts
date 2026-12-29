import { aerodynamicState, bankAngleRadAt } from './aero';
import { atmosphere, type AtmosphereState } from './atmosphere';
import {
  DEFAULT_MAX_TIME,
  DEFAULT_STOP_ALTITUDE,
  G0,
  MIN_TERMINAL_VELOCITY,
  MU_EARTH,
  OUTPUT_STEP,
  R_EARTH,
  RK4_DT,
} from './constants';
import type { Scenario } from './types';
import { degToRad, radToDeg } from './units';

/** State vector indices: [r, theta, V, gamma]. */
export type StateVector = [number, number, number, number];

export type TerminationReason = 'altitude' | 'velocity' | 'maxTime';

export interface TrajectorySample {
  t: number; // s
  r: number; // m geocentric radius
  theta: number; // rad downrange angle from entry point
  downrange: number; // m surface arc distance R_E * theta
  altitude: number; // m (z = r - R_E)
  velocity: number; // m/s
  gamma: number; // rad flight-path angle
  mach: number;
  bank: number; // rad
  density: number; // kg/m^3
  viscosity: number; // Pa*s
  soundSpeed: number; // m/s
  dynamicPressure: number; // Pa
  dragAccel: number; // m/s^2
  totalG: number; // aerodynamic load factor |a_D + a_L|/g0
  axialG: number; // D/(m*g0)
  dVdt: number; // m/s^2 inertial speed derivative
}

export interface TrajectoryIntegration {
  tEndSim: number; // s (actual integration termination time)
  duration: number; // s (last output sample time; (N-1)*outputStep)
  outputStep: number; // s
  samples: TrajectorySample[]; // length N = floor(duration / outputStep) + 1
  termination: TerminationReason;
}

/**
 * Planar 3-DOF lifting entry over spherical non-rotating Earth (§4.3).
 * Horizontal lift component is intentionally dropped in v1; ground track follows the
 * great circle defined by initial heading and arc distance s = R_E * theta.
 */
function derivatives(t: number, s: StateVector, scenario: Scenario, atmOut: AtmosphereState, out: StateVector): void {
  const r = s[0];
  const v = s[2];
  const gamma = s[3];

  const z = r - R_EARTH;
  atmosphere(z, atmOut);

  const vSafe = Math.max(v, 1);
  const mach = vSafe / atmOut.soundSpeed;
  const aero = aerodynamicState(atmOut.density, vSafe, mach, scenario);
  const sigma = bankAngleRadAt(scenario.entry, t);
  const gLocal = MU_EARTH / (r * r);

  out[0] = v * Math.sin(gamma); // dr/dt
  out[1] = (v * Math.cos(gamma)) / r; // dtheta/dt
  out[2] = -aero.dragAccel - gLocal * Math.sin(gamma); // dV/dt
  out[3] = (aero.liftAccel * Math.cos(sigma)) / vSafe + (vSafe / r - gLocal / vSafe) * Math.cos(gamma); // dgamma/dt
}

function makeSample(t: number, s: StateVector, scenario: Scenario): TrajectorySample {
  const r = s[0];
  const v = s[2];
  const gamma = s[3];
  const z = r - R_EARTH;
  const atm = atmosphere(z);
  const vSafe = Math.max(v, 1);
  const mach = vSafe / atm.soundSpeed;
  const aero = aerodynamicState(atm.density, vSafe, mach, scenario);
  const bank = bankAngleRadAt(scenario.entry, t);
  const gLocal = MU_EARTH / (r * r);
  return {
    t,
    r,
    theta: s[1],
    downrange: R_EARTH * s[1],
    altitude: z,
    velocity: v,
    gamma,
    mach,
    bank,
    density: atm.density,
    viscosity: atm.viscosity,
    soundSpeed: atm.soundSpeed,
    dynamicPressure: aero.qDynamic,
    dragAccel: aero.dragAccel,
    totalG: aero.totalG,
    axialG: aero.dragAccel / G0,
    dVdt: -aero.dragAccel - gLocal * Math.sin(gamma),
  };
}

/**
 * Integrate planar 3-DOF trajectory with fixed-step RK4 (dt = 0.1 s).
 * Terminates at z <= stopAltitude (default 10 km), V < 180 m/s, or t >= maxTime (default 1500 s).
 * Output samples are returned on the exact uniform grid t = k * outputStep (0.2 s),
 * N = floor(tEndSim / outputStep) + 1 samples ending at duration = (N - 1) * outputStep.
 */
export function integrateTrajectory(scenario: Scenario): TrajectoryIntegration {
  const outputStep = OUTPUT_STEP;
  const maxTime = scenario.maxTime ?? DEFAULT_MAX_TIME;
  const stopAlt = scenario.stopAltitude ?? DEFAULT_STOP_ALTITUDE;
  const { entry } = scenario;

  const r0 = R_EARTH + entry.altitude;
  const gamma0 = degToRad(entry.flightPathAngleDeg);
  const state: StateVector = [r0, 0, entry.velocity, gamma0];

  const k1: StateVector = [0, 0, 0, 0];
  const k2: StateVector = [0, 0, 0, 0];
  const k3: StateVector = [0, 0, 0, 0];
  const k4: StateVector = [0, 0, 0, 0];
  const tmp: StateVector = [0, 0, 0, 0];
  const atmScratch: AtmosphereState = {
    altitude: 0,
    temperature: 0,
    pressure: 0,
    density: 0,
    soundSpeed: 0,
    viscosity: 0,
  };

  const samples: TrajectorySample[] = [];
  let nextOutputIdx = 0;
  let t = 0;
  let termination: TerminationReason = 'maxTime';

  const recordIfDue = (time: number) => {
    while (nextOutputIdx * outputStep <= time + 1e-9) {
      const tOut = nextOutputIdx * outputStep;
      if (Math.abs(tOut - time) < 1e-9) {
        samples.push(makeSample(tOut, state, scenario));
        nextOutputIdx++;
      } else {
        break;
      }
    }
  };

  recordIfDue(0);

  const maxSteps = Math.ceil((maxTime + RK4_DT) / RK4_DT);
  for (let step = 1; step <= maxSteps; step++) {
    derivatives(t, state, scenario, atmScratch, k1);
    for (let i = 0; i < 4; i++) tmp[i] = state[i] + 0.5 * RK4_DT * k1[i];
    derivatives(t + 0.5 * RK4_DT, tmp, scenario, atmScratch, k2);
    for (let i = 0; i < 4; i++) tmp[i] = state[i] + 0.5 * RK4_DT * k2[i];
    derivatives(t + 0.5 * RK4_DT, tmp, scenario, atmScratch, k3);
    for (let i = 0; i < 4; i++) tmp[i] = state[i] + RK4_DT * k3[i];
    derivatives(t + RK4_DT, tmp, scenario, atmScratch, k4);

    for (let i = 0; i < 4; i++) {
      state[i] += (RK4_DT / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
    }
    t = step * RK4_DT;
    // Guard numerical roundoff on flight-path angle
    if (!Number.isFinite(state[0]) || !Number.isFinite(state[2])) {
      termination = 'altitude';
      break;
    }

    recordIfDue(t);

    const z = state[0] - R_EARTH;
    if (z <= stopAlt) {
      termination = 'altitude';
      break;
    }
    if (state[2] < MIN_TERMINAL_VELOCITY) {
      termination = 'velocity';
      break;
    }
    if (t >= maxTime - 1e-9) {
      termination = 'maxTime';
      break;
    }
  }

  const tEndSim = t;
  const nOut = Math.floor((tEndSim + 1e-9) / outputStep) + 1;
  // Ensure samples array has exactly nOut entries (truncate beyond last full output interval)
  if (samples.length > nOut) samples.length = nOut;
  const duration = nOut > 0 ? samples[nOut - 1].t : 0;

  return { tEndSim, duration, outputStep, samples, termination };
}

/**
 * Great-circle destination point from (lat0, lon0) along initial heading psi over arc angle delta (rad).
 * Returns degrees, longitude wrapped to (-180, 180].
 */
export function greatCirclePoint(
  lat0Deg: number,
  lon0Deg: number,
  headingDeg: number,
  deltaRad: number,
): { latitudeDeg: number; longitudeDeg: number } {
  const lat0 = degToRad(lat0Deg);
  const lon0 = degToRad(lon0Deg);
  const psi = degToRad(headingDeg);
  const sinLat2 =
    Math.sin(lat0) * Math.cos(deltaRad) + Math.cos(lat0) * Math.sin(deltaRad) * Math.cos(psi);
  const lat2 = Math.asin(Math.max(-1, Math.min(1, sinLat2)));
  const lon2 =
    lon0 +
    Math.atan2(
      Math.sin(psi) * Math.sin(deltaRad) * Math.cos(lat0),
      Math.cos(deltaRad) - Math.sin(lat0) * Math.sin(lat2),
    );
  let lonDeg = radToDeg(lon2);
  lonDeg = ((((lonDeg + 180) % 360) + 360) % 360) - 180;
  return { latitudeDeg: radToDeg(lat2), longitudeDeg: lonDeg };
}
