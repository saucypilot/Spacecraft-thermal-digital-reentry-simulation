import { Vector3 } from 'three';
import { R_EARTH } from '../physics/constants';
import type { Scenario, SimulationResult } from '../physics/types';
import { degToRad } from '../physics/units';

const METERS_PER_UNIT = 1_000_000;
export const EARTH_RADIUS = R_EARTH / METERS_PER_UNIT;
export type EarthScale = 'exaggerated' | 'true';

export function earthRadiusAt(altitude: number, scale: EarthScale): number {
  return EARTH_RADIUS + altitude * (scale === 'exaggerated' ? 12 : 1) / METERS_PER_UNIT;
}

/** A great circle in Three's Y-up globe frame. Its SphereGeometry seam lies at ±180°. */
export function createGroundTrack(entry: Scenario['entry']) {
  const latitude = degToRad(entry.latitudeDeg);
  const longitude = degToRad(entry.longitudeDeg);
  const heading = degToRad(entry.headingDeg);
  const sinLat = Math.sin(latitude);
  const cosLat = Math.cos(latitude);
  const sinLon = Math.sin(longitude);
  const cosLon = Math.cos(longitude);
  const start = new Vector3(cosLat * cosLon, sinLat, -cosLat * sinLon);
  const north = new Vector3(-sinLat * cosLon, cosLat, sinLat * sinLon);
  const east = new Vector3(-sinLon, 0, -cosLon);
  const along = north.multiplyScalar(Math.cos(heading)).addScaledVector(east, Math.sin(heading));

  return {
    normal: new Vector3().crossVectors(start, along),
    position(downrange: number, radius: number, out: Vector3): Vector3 {
      const angle = downrange / R_EARTH;
      return out.copy(start).multiplyScalar(radius * Math.cos(angle))
        .addScaledVector(along, radius * Math.sin(angle));
    },
    tangent(downrange: number, out: Vector3): Vector3 {
      const angle = downrange / R_EARTH;
      return out.copy(start).multiplyScalar(-Math.sin(angle)).addScaledVector(along, Math.cos(angle));
    },
  };
}

/** Keep mission endpoints and named events while capping GPU path vertices. */
export function trajectoryIndices(result: SimulationResult): number[] {
  const times = result.scalars.t;
  const indices = new Set<number>();
  for (const { t } of result.events) {
    let lo = 0;
    let hi = times.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (times[mid] < t) lo = mid + 1;
      else hi = mid;
    }
    if (lo < times.length) indices.add(lo);
  }
  const samples = Math.min(times.length, Math.max(2, 400 - indices.size));
  for (let i = 0; i < samples; i++) {
    indices.add(Math.round(i * (times.length - 1) / Math.max(samples - 1, 1)));
  }
  return [...indices].sort((a, b) => a - b);
}

/** Ignore sphere intersections beyond the point being projected. */
export function isBehindEarth(camera: Vector3, point: Vector3, ray: Vector3): boolean {
  if (point.lengthSq() < EARTH_RADIUS ** 2) return true;
  ray.subVectors(point, camera);
  const fraction = -camera.dot(ray) / ray.lengthSq();
  return fraction > 0 && fraction < 1 && ray.multiplyScalar(fraction).add(camera).lengthSq() < EARTH_RADIUS ** 2;
}
