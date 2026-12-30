import {
  BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Group, Line, LineBasicMaterial, LineDashedMaterial,
  Vector2, Vector3, type InterleavedBufferAttribute,
} from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { ENTRY_INTERFACE_ALTITUDE, R_EARTH } from '../physics/constants';
import type { ScalarSample, SimulationResult } from '../physics/types';
import { clamp } from '../physics/units';
import { createGroundTrack, EARTH_RADIUS, earthRadiusAt, trajectoryIndices, type EarthScale } from './earthTrack';

const COOL = new Color('#54d6ff');
const HOT = new Color('#ffa044');

type PathVertex = { time: number; position: Vector3; color: Color; distance: number };

function createArc(capacity: number, travelled: boolean) {
  const positions = new Float32Array(capacity * 6);
  const colors = travelled ? new Float32Array(positions.length) : null;
  const geometry = new LineSegmentsGeometry().setPositions(positions);
  if (colors) geometry.setColors(colors);
  const material = new LineMaterial({
    linewidth: travelled ? 2.8 : 1.7,
    color: travelled ? 'white' : '#84abd2',
    vertexColors: travelled,
    dashed: !travelled,
    dashSize: 0.12,
    gapSize: 0.10,
    transparent: !travelled,
    opacity: travelled ? 1 : 0.73,
    depthWrite: travelled,
  });
  const line = new LineSegments2(geometry, material);
  line.frustumCulled = false;
  if (!travelled) {
    // Let LineSegments2 define the attribute layout, then reuse its buffers for each split.
    line.computeLineDistances();
  }
  const positionBuffer = (geometry.getAttribute('instanceStart') as InterleavedBufferAttribute).data;
  const colorBuffer = (geometry.getAttribute('instanceColorStart') as InterleavedBufferAttribute | undefined)?.data;
  const distanceBuffer = (geometry.getAttribute('instanceDistanceStart') as InterleavedBufferAttribute | undefined)?.data;
  const distances = distanceBuffer?.array as Float32Array | undefined;
  positionBuffer.setUsage(DynamicDrawUsage);
  colorBuffer?.setUsage(DynamicDrawUsage);
  distanceBuffer?.setUsage(DynamicDrawUsage);
  let count = 0;

  return {
    line,
    material,
    clear() { count = 0; },
    segment(start: PathVertex, end: PathVertex) {
      const offset = count * 6;
      start.position.toArray(positions, offset);
      end.position.toArray(positions, offset + 3);
      if (colors) {
        start.color.toArray(colors, offset);
        end.color.toArray(colors, offset + 3);
      } else if (distances) {
        distances[count * 2] = start.distance;
        distances[count * 2 + 1] = end.distance;
      }
      count++;
    },
    upload() {
      line.visible = count > 0;
      geometry.instanceCount = count;
      positionBuffer.needsUpdate = true;
      if (colorBuffer) colorBuffer.needsUpdate = true;
      if (distanceBuffer) distanceBuffer.needsUpdate = true;
    },
  };
}

export class EarthTrajectory {
  readonly group = new Group();
  readonly track;
  readonly length: number;
  readonly maxAltitude: number;
  readonly marker = new Vector3();
  private indices: number[];
  private path: PathVertex[] = [];
  private travelled;
  private remaining;
  private interfaceRing;
  private live = { time: 0, position: this.marker, color: new Color(), distance: 0 };

  constructor(private result: SimulationResult, scale: EarthScale) {
    this.track = createGroundTrack(result.scenario.entry);
    this.indices = trajectoryIndices(result);
    this.length = result.scalars.downrange.at(-1) ?? 0;
    this.maxAltitude = result.scalars.altitude.reduce((a, b) => Math.max(a, b), 0);
    this.travelled = createArc(this.indices.length, true);
    this.remaining = createArc(this.indices.length, false);

    const guide = (count: number, radius: number, length: number) => {
      const vertices = new Float32Array((count + 1) * 3);
      const point = new Vector3();
      for (let i = 0; i <= count; i++) {
        this.track.position(i / count * length, radius, point).toArray(vertices, i * 3);
      }
      return new BufferGeometry().setAttribute('position', new BufferAttribute(vertices, 3));
    };
    const ground = new Line(
      guide(Math.max(1, this.indices.length - 1), EARTH_RADIUS + 0.003, this.length),
      new LineBasicMaterial({ color: '#54d6ff', transparent: true, opacity: 0.35, depthWrite: false }),
    );
    this.interfaceRing = new Line(
      guide(256, earthRadiusAt(ENTRY_INTERFACE_ALTITUDE, 'exaggerated'), 2 * Math.PI * R_EARTH),
      new LineDashedMaterial({ color: '#6c9cdb', dashSize: 0.07, gapSize: 0.09, transparent: true, opacity: 0.36, depthWrite: false }),
    ).computeLineDistances();
    this.group.add(ground, this.interfaceRing, this.remaining.line, this.travelled.line);
    this.setScale(scale);
  }

  setScale(scale: EarthScale): void {
    const s = this.result.scalars;
    this.path = this.indices.map((index) => ({
      time: s.t[index],
      position: this.track.position(s.downrange[index], earthRadiusAt(s.altitude[index], scale), new Vector3()),
      color: this.heatColor(new Color(), s.qTotalStag[index]),
      distance: 0,
    }));
    for (let i = 1; i < this.path.length; i++) {
      const previous = this.path[i - 1];
      this.path[i].distance = previous.distance + previous.position.distanceTo(this.path[i].position);
    }
  }

  setInterface(visible: boolean): void { this.interfaceRing.visible = visible; }

  forEachPosition(visit: (position: Vector3) => void): void {
    for (const vertex of this.path) visit(vertex.position);
  }

  setResolution(width: number, height: number): void {
    const resolution = new Vector2(width, height);
    this.travelled.material.resolution.copy(resolution);
    this.remaining.material.resolution.copy(resolution);
  }

  update(sample: ScalarSample, scale: EarthScale): void {
    this.track.position(sample.downrange, earthRadiusAt(sample.altitude, scale), this.marker);
    this.heatColor(this.live.color, sample.qTotalStag);
    this.travelled.clear();
    this.remaining.clear();
    for (let i = 1; i < this.path.length; i++) {
      const previous = this.path[i - 1];
      const next = this.path[i];
      if (next.time <= sample.t) {
        this.travelled.segment(previous, next);
      } else if (previous.time >= sample.t) {
        this.remaining.segment(previous, next);
      } else {
        const fraction = (sample.t - previous.time) / (next.time - previous.time);
        this.live.distance = previous.distance + fraction * (next.distance - previous.distance);
        this.travelled.segment(previous, this.live);
        this.remaining.segment(this.live, next);
      }
    }
    this.travelled.upload();
    this.remaining.upload();
  }

  private heatColor(color: Color, flux: number): Color {
    return color.copy(COOL).lerp(HOT, clamp(flux / Math.max(1e6, this.result.peaks.qTotal), 0, 1));
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const object of this.group.children) {
      const line = object as Line<BufferGeometry, LineBasicMaterial>;
      line.geometry.dispose();
      line.material.dispose();
    }
  }
}
