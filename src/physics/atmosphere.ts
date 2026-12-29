import { GAMMA_AIR, G0, R0_US76, R_AIR } from './constants';
import { clamp } from './units';

export interface AtmosphereState {
  altitude: number; // m (clamped geometric input)
  temperature: number; // K
  pressure: number; // Pa
  density: number; // kg/m^3
  soundSpeed: number; // m/s
  viscosity: number; // Pa*s
}

interface LayerSpec {
  hBase: number; // m (geopotential)
  lapseRate: number; // K/m (geopotential lapse rate)
  tBase: number; // K
  pBase: number; // Pa (computed progressively for exact boundary continuity)
}

const RAW_LAYERS: readonly [number, number, number][] = [
  // [H_b (m geopotential), L_b (K/m), T_b (K)]
  [0, -0.0065, 288.15],
  [11_000, 0, 216.65],
  [20_000, 0.001, 216.65],
  [32_000, 0.0028, 228.65],
  [47_000, 0, 270.65],
  [51_000, -0.0028, 270.65],
  [71_000, -0.002, 214.65],
  [84_852, 0, 186.946],
];

const P_SEA_LEVEL = 101_325; // Pa

/** Build layer table with progressively integrated base pressures (US Standard Atmosphere 1976). */
function buildLayers(): LayerSpec[] {
  const layers: LayerSpec[] = [];
  let p = P_SEA_LEVEL;
  for (let i = 0; i < RAW_LAYERS.length; i++) {
    const [hBase, lapseRate, tBase] = RAW_LAYERS[i];
    if (i > 0) {
      const prev = layers[i - 1];
      const dH = hBase - prev.hBase;
      const tTop = prev.tBase + prev.lapseRate * dH;
      p =
        prev.lapseRate === 0
          ? p * Math.exp((-G0 * dH) / (R_AIR * prev.tBase))
          : p * Math.pow(tTop / prev.tBase, -G0 / (R_AIR * prev.lapseRate));
    }
    layers.push({ hBase, lapseRate, tBase, pBase: p });
  }
  return layers;
}

export const US76_LAYERS: readonly LayerSpec[] = buildLayers();

export const MIN_ALTITUDE = 0; // m
export const MAX_ALTITUDE = 150_000; // m
const Z_TAIL = 86_000; // m geometric (~84.852 km geopotential)
const TAIL_SCALE_HEIGHT = 7_000; // m
const TAIL_T_TARGET = 200; // K asymptotic upper-tail temperature

function layerAtGeopotential(h: number): LayerSpec {
  let idx = 0;
  for (let i = 0; i < US76_LAYERS.length; i++) {
    if (h >= US76_LAYERS[i].hBase) idx = i;
  }
  return US76_LAYERS[idx];
}

/** Geometric altitude z (m) -> geopotential altitude H (m). */
export function geopotentialAltitude(z: number): number {
  return (R0_US76 * z) / (R0_US76 + z);
}

export function soundSpeed(temperatureK: number): number {
  return Math.sqrt(GAMMA_AIR * R_AIR * temperatureK);
}

/** Dynamic viscosity (Pa*s) via Sutherland's law. */
export function dynamicViscosity(temperatureK: number): number {
  return (1.458e-6 * temperatureK ** 1.5) / (temperatureK + 110.4);
}

function layerTemperaturePressure(l: LayerSpec, h: number): { temperature: number; pressure: number } {
  const temperature = l.tBase + l.lapseRate * (h - l.hBase);
  const pressure =
    l.lapseRate === 0
      ? l.pBase * Math.exp((-G0 * (h - l.hBase)) / (R_AIR * l.tBase))
      : l.pBase * Math.pow(temperature / l.tBase, -G0 / (R_AIR * l.lapseRate));
  return { temperature, pressure };
}

/**
 * US Standard Atmosphere 1976 (geopotential layer model) with a continuous exponential density
 * tail above 86 km geometric and temperature linearly relaxing toward 200 K up to 150 km.
 * Input geometric altitude is clamped to [0, 150 km].
 */
export function atmosphere(altitudeM: number, out?: AtmosphereState): AtmosphereState {
  const z = clamp(Number.isFinite(altitudeM) ? altitudeM : 0, MIN_ALTITUDE, MAX_ALTITUDE);
  const h = geopotentialAltitude(z);

  let temperature: number;
  let pressure: number;
  let density: number;

  if (z > Z_TAIL) {
    const boundary = layerAtGeopotential(geopotentialAltitude(Z_TAIL));
    const b = layerTemperaturePressure(boundary, geopotentialAltitude(Z_TAIL));
    const rho86 = b.pressure / (R_AIR * b.temperature);
    const dz = z - Z_TAIL;
    density = rho86 * Math.exp(-dz / TAIL_SCALE_HEIGHT);
    const frac = clamp(dz / (MAX_ALTITUDE - Z_TAIL), 0, 1);
    temperature = b.temperature + (TAIL_T_TARGET - b.temperature) * frac;
    pressure = density * R_AIR * temperature;
  } else {
    const layer = layerAtGeopotential(h);
    const tp = layerTemperaturePressure(layer, h);
    temperature = tp.temperature;
    pressure = tp.pressure;
    density = pressure / (R_AIR * temperature);
  }

  const result: AtmosphereState = out ?? {
    altitude: z,
    temperature: 0,
    pressure: 0,
    density: 0,
    soundSpeed: 0,
    viscosity: 0,
  };
  result.altitude = z;
  result.temperature = temperature;
  result.pressure = pressure;
  result.density = density;
  result.soundSpeed = soundSpeed(temperature);
  result.viscosity = dynamicViscosity(temperature);
  return result;
}
