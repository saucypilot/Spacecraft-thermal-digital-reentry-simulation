import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { R_EARTH } from '../src/physics/constants';
import { createPreset } from '../src/physics/presets';
import { createScalarSample, sampleScalars } from '../src/physics/sample';
import { simulate } from '../src/physics/simulate';
import { greatCirclePoint } from '../src/physics/trajectory';
import { degToRad } from '../src/physics/units';
import { EARTH_RADIUS, createGroundTrack, earthRadiusAt, isBehindEarth, trajectoryIndices } from '../src/viz/earthTrack';
import { EarthTrajectory } from '../src/viz/EarthTrajectory';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';

describe('Earth viewport geography and time', () => {
  it('matches the flight model across the antimeridian and the globe texture axes', () => {
    const entry = { ...createPreset('apollo-lunar').entry, latitudeDeg: 14, longitudeDeg: 179, headingDeg: 65 };
    const track = createGroundTrack(entry);
    const destination = greatCirclePoint(entry.latitudeDeg, entry.longitudeDeg, entry.headingDeg, 0.7);
    expect(destination.longitudeDeg).toBeLessThan(0);
    const lat = degToRad(destination.latitudeDeg);
    const lon = degToRad(destination.longitudeDeg);
    const expected = new Vector3(Math.cos(lat) * Math.cos(lon), Math.sin(lat), -Math.cos(lat) * Math.sin(lon));
    expect(track.position(0.7 * R_EARTH, 1, new Vector3()).distanceTo(expected)).toBeLessThan(1e-10);
    const equator = createGroundTrack({ ...entry, latitudeDeg: 0, longitudeDeg: 0, headingDeg: 90 });
    expect(equator.position(Math.PI * R_EARTH / 2, 1, new Vector3()).distanceTo(new Vector3(0, 0, -1)))
      .toBeLessThan(1e-10);
  });

  it('scales altitude only and hides labels behind the solid globe', () => {
    const high = earthRadiusAt(120_000, 'exaggerated');
    const low = earthRadiusAt(120_000, 'true');
    expect(high - EARTH_RADIUS).toBeCloseTo(12 * (low - EARTH_RADIUS));
    const camera = new Vector3(0, 0, 18);
    const ray = new Vector3();
    expect(isBehindEarth(camera, new Vector3(0, 0, low), ray)).toBe(false);
    expect(isBehindEarth(camera, new Vector3(0, 0, EARTH_RADIUS - 0.001), ray)).toBe(true);
    expect(isBehindEarth(camera, new Vector3(0, 0, -high), ray)).toBe(true);
    // An elevated point beyond the near hemisphere can still appear above the limb.
    expect(isBehindEarth(camera, new Vector3(high, 0, -0.3), ray)).toBe(false);
  });

  it('bounds path sampling and joins both split lines to the exact playback position', () => {
    const result = simulate(createPreset('skip-entry'));
    const indices = trajectoryIndices(result);
    expect(indices.length).toBeLessThanOrEqual(400);
    expect(indices[0]).toBe(0);
    expect(indices.at(-1)).toBe(result.scalars.t.length - 1);
    const arc = new EarthTrajectory(result, 'true');
    const [remaining, travelled] = arc.group.children.filter((child) => child instanceof LineSegments2);
    const sample = createScalarSample();
    const marker = new Vector3();
    try {
      arc.update(sampleScalars(result, 0, sample), 'true');
      expect(travelled.visible).toBe(false);
      const mid = result.meta.duration * 0.73 + 0.019;
      arc.update(sampleScalars(result, mid, sample), 'true');
      const travelledEnd = travelled.geometry.getAttribute('instanceEnd');
      const remainingStart = remaining.geometry.getAttribute('instanceStart');
      expect(marker.fromBufferAttribute(travelledEnd, travelled.geometry.instanceCount - 1)
        .distanceTo(arc.marker)).toBeLessThan(1e-6);
      expect(marker.fromBufferAttribute(remainingStart, 0).distanceTo(arc.marker)).toBeLessThan(1e-6);
      arc.update(sampleScalars(result, result.meta.duration, sample), 'true');
      expect(remaining.visible).toBe(false);
    } finally {
      arc.dispose();
    }
  });
});
