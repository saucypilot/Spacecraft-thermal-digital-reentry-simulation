import {
  AmbientLight, Box3, BufferAttribute, BufferGeometry, DirectionalLight, DynamicDrawUsage, Group, Mesh,
  MeshStandardMaterial, PerspectiveCamera, Points, Scene, Vector3, WebGLRenderer,
} from 'three';
import { atmosphere } from '../physics/atmosphere';
import { createScalarSample, sampleScalars, sampleSurface } from '../physics/sample';
import type { SimulationResult } from '../physics/types';
import { clamp, smoothstep } from '../physics/units';
import { createBackshell, createShield, createShock } from './geometry';
import { createBowShockMaterial, createHeatShieldMaterial, createWakeMaterial } from './closeupMaterials';

export type CloseupCamera = 'chase' | 'front' | 'side';

const CAMERA_POSES = {
  chase: [0.87, 0.2],
  front: [0, 0],
  side: [Math.PI / 2, 0.05],
} as const;
const WAKE_COUNT = 600;

export function shockIntensity(mach: number, flux: number): number {
  return smoothstep(1.2, 1.7, mach) * smoothstep(20_000, 65_000, flux) * Math.min(1, flux / 2e6);
}

function createCapsule(result: SimulationResult) {
  const { noseRadius: nose, baseRadius: base } = result.scenario.vehicle;
  const { ablatorThickness } = result.scenario.tps;
  const { nTheta, nPhi } = result.meta;
  const group = new Group();
  const shield = createShield(nose, base, nTheta, nPhi);
  const fields = Array.from({ length: 5 }, () => new Float32Array(nTheta * nPhi));
  const shieldMaterial = createHeatShieldMaterial(ablatorThickness);
  const shell = createBackshell(nose, base, ablatorThickness * 0.35);
  const shellMaterial = new MeshStandardMaterial({ color: '#65788b', roughness: 0.63, metalness: 0.3 });
  const shock = createShock(nose, base);
  const coreMaterial = createBowShockMaterial(false);
  const glowMaterial = createBowShockMaterial(true);
  const core = new Mesh(shock, coreMaterial);
  const glow = new Mesh(shock, glowMaterial);
  const layers = [glow, core];
  glow.scale.set(1, 1.055, 1.055);
  core.renderOrder = 2;
  glow.renderOrder = 1;
  group.rotation.z = -result.scenario.entry.angleOfAttackDeg * Math.PI / 180;
  group.add(new Mesh(shell, shellMaterial), new Mesh(shield.geometry, shieldMaterial));
  const { mach, qTotalStag, shockStandoff } = result.scalars;
  let maxStandoff = 0;
  for (let i = 0; i < mach.length; i++) {
    if (shockIntensity(mach[i], qTotalStag[i]) > 0.01) maxStandoff = Math.max(maxStandoff, shockStandoff[i]);
  }
  const bounds = new Box3().setFromObject(group);
  group.add(glow, core);
  if (maxStandoff) {
    glow.position.x = maxStandoff + 0.045 * base;
    bounds.expandByObject(glow);
    glow.position.x = 0;
  }
  return {
    group,
    bounds,
    update(time: number, sample: ReturnType<typeof createScalarSample>, intensity: number) {
      sampleSurface(result, time, fields[0], fields[1], fields[2], fields[3], fields[4]);
      shield.update(fields);
      core.visible = glow.visible = intensity > 0;
      if (!core.visible) return;
      const temperature = atmosphere(sample.altitude).temperature * (1 + 0.2 * sample.mach ** 2);
      for (const layer of layers) {
        layer.position.x = sample.shockStandoff + (layer === glow ? 0.045 * base : 0);
        layer.material.uniforms.uIntensity.value = intensity;
        layer.material.uniforms.uTime.value = time;
        layer.material.uniforms.uTemperature.value = temperature;
      }
    },
    dispose() {
      group.removeFromParent();
      for (const geometry of [shield.geometry, shell, shock]) geometry.dispose();
      for (const material of [shieldMaterial, shellMaterial, coreMaterial, glowMaterial]) material.dispose();
    },
  };
}

function createWake() {
  const positions = new Float32Array(WAKE_COUNT * 3);
  const fades = new Float32Array(WAKE_COUNT);
  const position = new BufferAttribute(positions, 3).setUsage(DynamicDrawUsage);
  const fade = new BufferAttribute(fades, 1).setUsage(DynamicDrawUsage);
  const geometry = new BufferGeometry().setAttribute('position', position).setAttribute('aFade', fade);
  const material = createWakeMaterial();
  const points = new Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 3;
  return {
    points,
    setPixelRatio(ratio: number) { material.uniforms.uPixelRatio.value = ratio; },
    update(base: number, sample: ReturnType<typeof createScalarSample>, intensity: number) {
      points.visible = intensity > 0;
      if (!points.visible) return;
      material.uniforms.uIntensity.value = intensity * (0.35 + 0.65 * smoothstep(0, 0.0005, sample.density));
      // Use accumulated travel rather than wall time so replaying a seek reproduces the wake.
      const travel = sample.downrange / 30_000;
      for (let i = 0; i < WAKE_COUNT; i++) {
        const age = (i * 0.61803398875 + travel * (0.9 + 0.05 * (i % 7))) % 1;
        const phi = i * 2.39996323;
        const radius = base * (1.04 + 0.055 * (i % 5) + 0.42 * age);
        const offset = i * 3;
        positions[offset] = -base * (0.16 + 3.9 * age);
        positions[offset + 1] = radius * Math.cos(phi);
        positions[offset + 2] = radius * Math.sin(phi);
        fades[i] = smoothstep(0, 0.1, age) * (1 - age) ** 2;
      }
      position.needsUpdate = fade.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

/** Owns the canvas and GPU resources. Mission time comes from the shared playback engine. */
export class CloseupRenderer {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(39, 1, 0.05, 200);
  private observer: ResizeObserver;
  private wake = createWake();
  private sample = createScalarSample();
  private target = new Vector3();
  private backwards = new Vector3();
  private right = new Vector3();
  private up = new Vector3();
  private corner = new Vector3();
  private e2e = new URLSearchParams(window.location.search).get('e2e') === '1';
  private result: SimulationResult | null = null;
  private capsule: ReturnType<typeof createCapsule> | null = null;
  private time = 0;
  private sampledTime = -1;
  private width = 0;
  private height = 0;
  private azimuth: number = CAMERA_POSES.chase[0];
  private elevation: number = CAMERA_POSES.chase[1];
  private zoom = 1;
  private pointer: number | null = null;
  private contextLost = false;

  constructor(
    private host: HTMLElement,
    private onReset: () => void,
    private onOrbit: () => void,
    private onContextChange: (lost: boolean) => void,
  ) {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2', { alpha: true, antialias: true });
    if (!context) {
      this.wake.dispose();
      throw new Error('WebGL 2 unavailable');
    }
    this.renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
    this.renderer.setClearColor(0x000000, 0);
    canvas.setAttribute('aria-hidden', 'true');
    const key = new DirectionalLight('#b8d7ff', 2.6);
    key.position.set(3, 6, 5);
    const fill = new DirectionalLight('#eab8aa', 1.5);
    fill.position.set(-4, -2, -3);
    this.scene.add(new AmbientLight('#cadcff', 1.15), key, fill, this.wake.points);
    this.wake.points.visible = false;

    host.append(canvas);
    this.observer = new ResizeObserver(this.resize);
    this.observer.observe(host);
    canvas.addEventListener('pointerdown', this.pointerDown);
    canvas.addEventListener('pointermove', this.pointerMove);
    canvas.addEventListener('lostpointercapture', this.pointerEnd);
    canvas.addEventListener('wheel', this.wheel, { passive: false });
    canvas.addEventListener('dblclick', this.onReset);
    canvas.addEventListener('webglcontextlost', this.onContextLost);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored);
    host.addEventListener('keydown', this.keyDown);
    document.addEventListener('visibilitychange', this.draw);
    this.resize();
  }

  setResult(result: SimulationResult | null, time: number): void {
    if (this.result !== result) {
      this.capsule?.dispose();
      this.result = result;
      this.capsule = result ? createCapsule(result) : null;
      if (this.capsule) this.scene.add(this.capsule.group);
      else this.wake.points.visible = false;
      this.sampledTime = -1;
      this.positionCamera();
    }
    this.update(time);
  }

  setCamera(preset: CloseupCamera): void {
    [this.azimuth, this.elevation] = CAMERA_POSES[preset];
    this.zoom = 1;
    this.positionCamera();
    this.draw();
  }

  update = (time: number): void => {
    if (time === this.time && time === this.sampledTime) return;
    this.time = time;
    this.draw();
  };

  private draw = (): void => {
    if (document.hidden || this.contextLost || !this.width || !this.height) return;
    if (this.result && this.capsule && this.time !== this.sampledTime) {
      sampleScalars(this.result, this.time, this.sample);
      const intensity = shockIntensity(this.sample.mach, this.sample.qTotalStag);
      this.capsule.update(this.time, this.sample, intensity);
      this.wake.update(this.result.scenario.vehicle.baseRadius, this.sample, intensity);
      this.sampledTime = this.time;
    }
    this.renderer.render(this.scene, this.camera);
    if (this.e2e && this.result) {
      this.renderer.domElement.dataset.drawnTime = String(this.sampledTime);
      this.renderer.domElement.dataset.cameraAzimuth = String(this.azimuth);
    }
  };

  private resize = (): void => {
    this.width = this.host.clientWidth;
    this.height = this.host.clientHeight;
    if (!this.width || !this.height) return;
    const ratio = Math.min(window.devicePixelRatio, 1.5);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(this.width, this.height, false);
    this.wake.setPixelRatio(ratio);
    this.camera.aspect = this.width / this.height;
    this.positionCamera();
    this.draw();
  };

  private positionCamera(): void {
    const bounds = this.capsule?.bounds;
    if (!bounds) return;
    bounds.getCenter(this.target);
    const horizontal = Math.cos(this.elevation);
    const sin = Math.sin(this.azimuth);
    const cos = Math.cos(this.azimuth);
    this.backwards.set(cos * horizontal, Math.sin(this.elevation), sin * horizontal);
    this.right.set(sin, 0, -cos);
    this.up.crossVectors(this.backwards, this.right);

    // Fit all eight bounds corners in perspective, leaving room for the instruments.
    const vertical = Math.tan(this.camera.fov * Math.PI / 360) * 0.74;
    const lateral = vertical * this.camera.aspect;
    let fit = 0;
    let near = 0;
    for (let i = 0; i < 8; i++) {
      this.corner.set(i & 1 ? bounds.max.x : bounds.min.x, i & 2 ? bounds.max.y : bounds.min.y,
        i & 4 ? bounds.max.z : bounds.min.z).sub(this.target);
      const depth = this.corner.dot(this.backwards);
      near = Math.max(near, depth);
      fit = Math.max(fit, depth + Math.max(
        Math.abs(this.corner.dot(this.right)) / lateral, Math.abs(this.corner.dot(this.up)) / vertical,
      ));
    }
    const distance = Math.max(fit * this.zoom, near + this.camera.near * 3);
    this.camera.position.copy(this.target).addScaledVector(this.backwards, distance);
    this.camera.far = Math.max(200, distance * 3);
    this.camera.lookAt(this.target);
    this.camera.updateProjectionMatrix();
  }

  private pointerDown = (event: PointerEvent): void => {
    if (!event.isPrimary || event.button !== 0) return;
    this.pointer = event.pointerId;
    this.renderer.domElement.setPointerCapture(event.pointerId);
  };

  private pointerMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.pointer || (!event.movementX && !event.movementY)) return;
    this.azimuth -= event.movementX * 0.008;
    this.elevation = clamp(this.elevation + event.movementY * 0.008, -1.45, 1.45);
    this.onOrbit();
    this.positionCamera();
    this.draw();
  };

  private pointerEnd = (): void => { this.pointer = null; };

  private wheel = (event: WheelEvent): void => {
    event.preventDefault();
    const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.height : 1;
    this.zoom = clamp(this.zoom * Math.exp(event.deltaY * scale * 0.001), 0.53, 2.35);
    this.onOrbit();
    this.positionCamera();
    this.draw();
  };

  private keyDown = (event: KeyboardEvent): void => {
    if (event.altKey || event.ctrlKey || event.metaKey || this.contextLost) return;
    switch (event.key) {
      case 'ArrowLeft': this.azimuth += 0.12; break;
      case 'ArrowRight': this.azimuth -= 0.12; break;
      case 'ArrowUp': this.elevation = clamp(this.elevation + 0.12, -1.45, 1.45); break;
      case 'ArrowDown': this.elevation = clamp(this.elevation - 0.12, -1.45, 1.45); break;
      case '+':
      case '=': this.zoom = clamp(this.zoom * 0.9, 0.53, 2.35); break;
      case '-': this.zoom = clamp(this.zoom / 0.9, 0.53, 2.35); break;
      default: return;
    }
    event.preventDefault();
    this.onOrbit();
    this.positionCamera();
    this.draw();
  };

  private onContextLost = (): void => {
    this.contextLost = true;
    this.onContextChange(true);
  };

  private onContextRestored = (): void => {
    this.contextLost = false;
    this.onContextChange(false);
    this.resize();
  };

  dispose(): void {
    const canvas = this.renderer.domElement;
    this.observer.disconnect();
    document.removeEventListener('visibilitychange', this.draw);
    this.host.removeEventListener('keydown', this.keyDown);
    canvas.removeEventListener('pointerdown', this.pointerDown);
    canvas.removeEventListener('pointermove', this.pointerMove);
    canvas.removeEventListener('lostpointercapture', this.pointerEnd);
    canvas.removeEventListener('wheel', this.wheel);
    canvas.removeEventListener('dblclick', this.onReset);
    canvas.removeEventListener('webglcontextlost', this.onContextLost);
    canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.capsule?.dispose();
    this.wake.dispose();
    this.renderer.dispose();
    canvas.remove();
  }
}
