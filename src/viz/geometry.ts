import {
  BufferAttribute, BufferGeometry, DynamicDrawUsage, LatheGeometry, Vector2,
} from 'three';
import { capHalfAngle } from '../physics/aero';

const TAU = 2 * Math.PI;

/** Circular rings in the YZ plane, with outward winding toward the +X nose. */
function capGeometry(rings: number, segments: number, point: (u: number) => [number, number]): BufferGeometry {
  const count = 1 + rings * segments;
  const positions = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  const indices = [];
  positions[0] = point(0)[0];
  for (let ring = 1; ring <= rings; ring++) {
    const u = ring / rings;
    const [x, radius] = point(u);
    const start = 1 + (ring - 1) * segments;
    for (let azimuth = 0; azimuth < segments; azimuth++) {
      const phi = azimuth * TAU / segments;
      const vertex = start + azimuth;
      const next = start + (azimuth + 1) % segments;
      positions.set([x, radius * Math.cos(phi), radius * Math.sin(phi)], vertex * 3);
      uv[vertex * 2] = u;
      if (ring === 1) indices.push(0, vertex, next);
      else indices.push(vertex - segments, vertex, next, vertex - segments, next, next - segments);
    }
  }

  const geometry = new BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new BufferAttribute(uv, 2));
  geometry.computeVertexNormals();
  return geometry;
}

export function createShield(nose: number, base: number, rings: number, segments: number) {
  const halfAngle = capHalfAngle(nose, base);
  // Keep interior vertices at the simulated cell centers; add a shoulder ring for a closed silhouette.
  const geometry = capGeometry(rings + 1, segments, (u) => {
    const ring = Math.round(u * (rings + 1));
    const theta = ring > rings ? halfAngle : Math.max(0, (ring - 0.5) / rings) * halfAngle;
    return [nose * (Math.cos(theta) - 1), nose * Math.sin(theta)];
  });
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  for (let i = 0; i < position.count; i++) {
    normal.setXYZ(i, 1 + position.getX(i) / nose, position.getY(i) / nose, position.getZ(i) / nose);
  }

  const fields = ['aFlux', 'aTemp', 'aRecession', 'aChar', 'aLoad'].map((name) => {
    const attribute = new BufferAttribute(new Float32Array(position.count), 1);
    geometry.setAttribute(name, attribute.setUsage(DynamicDrawUsage));
    return attribute;
  });
  return {
    geometry,
    update(samples: Float32Array[]) {
      fields.forEach((attribute, field) => {
        const data = samples[field];
        const vertices = attribute.array as Float32Array;
        let pole = 0;
        for (let phi = 0; phi < segments; phi++) pole += data[phi];
        vertices[0] = pole / segments;
        vertices.set(data, 1);
        for (let phi = 0; phi < segments; phi++) {
          vertices[1 + data.length + phi] = data[data.length - segments + phi];
        }
        attribute.needsUpdate = true;
      });
    },
  };
}

export function createBackshell(nose: number, base: number, thickness: number): LatheGeometry {
  const shoulder = nose * (Math.cos(capHalfAngle(nose, base)) - 1);
  const profile = [
    [0, -1.46], [0.37, -1.46], [0.53, -1.42], [0.60, -1.35], [0.62, -1.22],
    [0.62, -1.12], [0.96, -0.12], [1, -0.055], [1, 0],
  ].map(([r, x]) => new Vector2(r * base, shoulder + x * base));
  // Roll the shoulder inward underneath the displaced shield to keep the edge closed.
  profile.push(new Vector2(Math.max(base - thickness, 0), shoulder + thickness * 0.4));
  const geometry = new LatheGeometry(profile, 72);
  geometry.rotateZ(-Math.PI / 2);
  return geometry;
}

export function createShock(nose: number, base: number): BufferGeometry {
  const depth = nose * (1 - Math.cos(capHalfAngle(nose, base)));
  return capGeometry(16, 64, (u) => [-(depth + 0.44 * base) * u * u, 1.35 * base * u]);
}
