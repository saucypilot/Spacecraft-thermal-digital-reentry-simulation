import {
  BufferGeometry, Float32BufferAttribute, Line, LineBasicMaterial, PerspectiveCamera, Points, Quaternion,
  Scene, Mesh, ShaderMaterial, SphereGeometry, Spherical, SRGBColorSpace, TextureLoader, Vector3, WebGLRenderer,
  type Texture,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createScalarSample, sampleScalars } from '../physics/sample';
import type { SimulationResult } from '../physics/types';
import { clamp, toKm, toKmS } from '../physics/units';
import { createAtmosphereMaterial, createEarthMaterial } from './earthMaterials';
import { EARTH_RADIUS, earthRadiusAt, isBehindEarth, type EarthScale } from './earthTrack';
import { EarthTrajectory } from './EarthTrajectory';
import { createGlobeTexture } from './globeTexture';

function createCapsuleMarker() {
  const geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute([0, 0, 0], 3));
  return new Points(geometry, new ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uDpr: { value: 1 } },
    transparent: true,
    depthWrite: false,
    vertexShader: `
      uniform float uDpr;
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = 25.0 * uDpr;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      void main() {
        float radius = length(gl_PointCoord * 2.0 - 1.0);
        float pulse = 0.5 + 0.5 * sin(uTime * 0.7);
        float ring = 1.0 - smoothstep(0.022, 0.11, abs(radius - (0.60 + 0.13 * pulse)));
        float core = 1.0 - smoothstep(0.20, 0.36, radius);
        float glow = 1.0 - smoothstep(0.14, 0.92, radius);
        gl_FragColor = vec4(mix(vec3(1.0, 0.29, 0.045), vec3(1.0, 0.91, 0.63), core),
          max(core, max(glow * 0.35, ring * (0.7 - 0.24 * pulse))));
        #include <colorspace_fragment>
      }
    `,
  }));
}

interface EarthRendererOptions {
  label: HTMLElement;
  onContextChange(lost: boolean): void;
  isPlaying(): boolean;
  dayMap?: string;
}

/** Two sources of draws: the mission clock and a short on-demand orbit update while paused. */
export class EarthRenderer {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(42, 1, 0.025, 120);
  private controls: OrbitControls;
  private texture: Texture = createGlobeTexture();
  private globe = new Mesh(new SphereGeometry(EARTH_RADIUS, 96, 64), createEarthMaterial(this.texture));
  private atmosphere = new Mesh(new SphereGeometry(EARTH_RADIUS + 0.1, 96, 64), createAtmosphereMaterial());
  private marker = createCapsuleMarker();
  private tick = new Line(
    new BufferGeometry().setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0], 3)),
    new LineBasicMaterial({ color: '#ffd999', transparent: true, opacity: 0.81, depthWrite: false }),
  );
  private observer: ResizeObserver;
  private result: SimulationResult | null = null;
  private arc: EarthTrajectory | null = null;
  private sample = createScalarSample();
  private scale: EarthScale = 'exaggerated';
  private follow = false;
  private autoFit = true;
  private interfaceVisible = true;
  private time = 0;
  private sampledTime = -1;
  private width = 0;
  private height = 0;
  private contextLost = false;
  private disposed = false;
  private frame: number | null = null;
  private position = new Vector3();
  private direction = new Vector3();
  private offset = new Vector3();
  private oldRadial = new Vector3();
  private newRadial = new Vector3();
  private rotation = new Quaternion();
  private orbit = new Spherical();
  private projected = new Vector3();
  private labelVisible = false;
  private e2e = new URLSearchParams(window.location.search).get('e2e') === '1';

  constructor(private host: HTMLElement, private options: EarthRendererOptions) {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2', { alpha: true, antialias: true });
    if (!context) {
      this.disposeScene();
      throw new Error('WebGL 2 unavailable');
    }
    this.renderer = new WebGLRenderer({ context, canvas, alpha: true, antialias: true });
    this.renderer.setClearColor(0x000000, 0);
    canvas.setAttribute('aria-hidden', 'true');
    this.atmosphere.renderOrder = 1;
    this.tick.renderOrder = 2;
    this.marker.renderOrder = 3;
    this.tick.visible = this.marker.visible = false;
    this.scene.add(this.globe, this.atmosphere, this.tick, this.marker);

    host.append(canvas);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.16;
    this.controls.enablePan = false;
    this.controls.minDistance = EARTH_RADIUS + 0.7;
    this.controls.maxDistance = EARTH_RADIUS * 10;
    this.controls.addEventListener('change', this.queueDraw);
    this.controls.addEventListener('start', this.onOrbitStart);
    canvas.addEventListener('webglcontextlost', this.onContextLost);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored);
    host.addEventListener('keydown', this.keyDown);
    document.addEventListener('visibilitychange', this.onVisibility);
    this.observer = new ResizeObserver(this.resize);
    this.observer.observe(host);
    this.resize();
    this.resetView();

    if (options.dayMap) {
      new TextureLoader().load(options.dayMap, (texture) => {
        if (this.disposed) {
          texture.dispose();
          return;
        }
        texture.colorSpace = SRGBColorSpace;
        texture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
        this.texture.dispose();
        this.texture = texture;
        this.globe.material.uniforms.uAlbedo.value = texture;
        this.draw();
      });
    }
  }

  setResult(result: SimulationResult | null, time: number): void {
    if (this.result !== result) {
      this.result = result;
      this.arc?.dispose();
      this.arc = result ? new EarthTrajectory(result, this.scale) : null;
      if (this.arc) {
        this.scene.add(this.arc.group);
        this.arc.setResolution(this.width, this.height);
        this.arc.setInterface(this.interfaceVisible && this.scale === 'exaggerated');
      }
      this.marker.visible = this.tick.visible = !!this.arc;
      this.sampledTime = -1;
      this.time = time;
      this.sampleAtTime();
      this.resetView();
    } else {
      this.update(time);
    }
  }

  setScale(scale: EarthScale): void {
    if (scale === this.scale) return;
    this.scale = scale;
    this.arc?.setScale(scale);
    this.arc?.setInterface(this.interfaceVisible && scale === 'exaggerated');
    this.sampledTime = -1;
    this.updateCameraLimits();
    if (this.autoFit && !this.follow) this.resetView();
    else this.draw();
  }

  setInterface(visible: boolean): void {
    this.interfaceVisible = visible;
    this.arc?.setInterface(visible && this.scale === 'exaggerated');
    this.draw();
  }

  setFollow(follow: boolean): void {
    if (this.follow === follow) return;
    this.follow = follow;
    this.resetView();
  }

  resetView = (): void => {
    const arc = this.arc;
    this.autoFit = !this.follow;
    this.updateCameraLimits();
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = true;
    if (this.follow && arc) {
      this.controls.minDistance = 2.5;
      this.controls.target.copy(arc.marker);
      this.camera.position.copy(arc.marker)
        .addScaledVector(this.direction.copy(arc.marker).normalize(), 4.1)
        .addScaledVector(arc.track.normal, 5.2);
    } else {
      this.controls.minDistance = EARTH_RADIUS + 0.7;
      this.controls.target.set(0, 0, 0);
      this.direction.set(-0.5, 0.4, 0.9).normalize();
      if (arc) {
        const middle = arc.length / 2;
        arc.track.position(middle, 1, this.direction);
        this.controls.target.copy(this.direction).multiplyScalar(EARTH_RADIUS * 0.12);
        this.direction.addScaledVector(arc.track.normal, 0.67).normalize();
      }
      const halfFov = this.camera.fov * Math.PI / 360;
      const horizontal = Math.atan(Math.tan(halfFov) * this.camera.aspect);
      const distance = Math.max(EARTH_RADIUS * 2.55,
        EARTH_RADIUS / Math.sin(Math.min(horizontal, halfFov)) * 1.12);
      this.camera.position.copy(this.direction).multiplyScalar(distance);
      if (arc) this.fitVisibleArc(arc);
    }
    this.controls.update();
    this.draw();
  };

  update = (time: number): void => {
    if (time === this.time && time === this.sampledTime && this.frame === null) return;
    this.time = time;
    this.draw();
  };

  /** Fit the actual sampled points in perspective, including high-altitude skips. */
  private fitVisibleArc(arc: EarthTrajectory): void {
    this.camera.lookAt(this.controls.target);
    this.camera.updateMatrixWorld();
    const right = new Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
    const up = new Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
    const backward = new Vector3().setFromMatrixColumn(this.camera.matrixWorld, 2);
    const vertical = Math.tan(this.camera.fov * Math.PI / 360) * 0.85;
    const horizontal = vertical * this.camera.aspect;
    let fit = this.camera.position.distanceTo(this.controls.target);
    arc.forEachPosition((point) => {
      this.offset.subVectors(point, this.controls.target);
      const depth = this.offset.dot(backward);
      fit = Math.max(fit, depth + Math.max(
        Math.abs(this.offset.dot(right)) / horizontal,
        Math.abs(this.offset.dot(up)) / vertical,
        this.camera.near * 2,
      ));
    });
    this.updateCameraLimits(fit);
    this.camera.position.copy(this.controls.target).addScaledVector(backward, fit);
  }

  private updateCameraLimits(minimumFit = 0): void {
    const radius = Math.max(EARTH_RADIUS, earthRadiusAt(this.arc?.maxAltitude ?? 0, this.scale));
    this.controls.maxDistance = Math.max(EARTH_RADIUS * 10, radius * 3, minimumFit * 2);
    this.camera.far = Math.max(120, this.controls.maxDistance + radius * 2);
    this.camera.updateProjectionMatrix();
  }

  private sampleAtTime(): void {
    const arc = this.arc;
    if (!arc || !this.result || this.sampledTime === this.time) return;
    sampleScalars(this.result, this.time, this.sample);
    arc.update(this.sample, this.scale);
    if (this.follow && this.sampledTime >= 0) {
      this.oldRadial.copy(this.controls.target).normalize();
      this.newRadial.copy(arc.marker).normalize();
      this.rotation.setFromUnitVectors(this.oldRadial, this.newRadial);
      this.offset.subVectors(this.camera.position, this.controls.target).applyQuaternion(this.rotation);
      this.controls.target.copy(arc.marker);
      this.camera.position.copy(arc.marker).add(this.offset);
    } else if (this.follow && this.controls.target.lengthSq() > 0) {
      // A scale change moves the target radially; retain the existing camera offset.
      this.camera.position.sub(this.controls.target).add(arc.marker);
      this.controls.target.copy(arc.marker);
    }
    this.marker.position.copy(arc.marker);
    this.marker.material.uniforms.uTime.value = this.time;
    this.options.label.textContent = `ALT ${toKm(this.sample.altitude).toFixed(1)} km · ${toKmS(this.sample.velocity).toFixed(2)} km/s`;
    const tangent = arc.track.tangent(this.sample.downrange, this.direction);
    this.tick.position.copy(arc.marker).addScaledVector(tangent, 0.20);
    this.tick.quaternion.setFromUnitVectors(this.position.set(1, 0, 0), tangent);
    this.tick.scale.x = 0.25;
    this.sampledTime = this.time;
  }

  private draw = (): void => {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    if (!this.drawable()) return;
    this.sampleAtTime();
    this.controls.update();
    const minimumRadius = EARTH_RADIUS + 0.4;
    if (this.camera.position.lengthSq() < minimumRadius ** 2) {
      if (this.camera.position.lengthSq() < 1e-6) this.camera.position.copy(this.controls.target);
      this.camera.position.setLength(minimumRadius);
      this.camera.lookAt(this.controls.target);
    }
    this.camera.updateMatrixWorld();
    this.projectLabel();
    this.renderer.render(this.scene, this.camera);
    if (this.e2e && this.arc) {
      const { dataset } = this.renderer.domElement;
      dataset.drawnTime = String(this.sampledTime);
      dataset.scale = this.scale;
      dataset.markerRadius = String(this.marker.position.length());
      dataset.following = String(this.follow && this.controls.target.distanceToSquared(this.marker.position) < 1e-8);
      dataset.interfaceVisible = String(this.interfaceVisible && this.scale === 'exaggerated');
    }
  };

  private projectLabel(): void {
    const label = this.options.label;
    if (!this.arc || isBehindEarth(this.camera.position, this.marker.position, this.offset)) {
      label.hidden = true;
      this.labelVisible = false;
      return;
    }
    const p = this.projected.copy(this.marker.position).project(this.camera);
    const visible = p.z >= -1 && p.z <= 1 && Math.abs(p.x) < 0.98 && Math.abs(p.y) < 0.98;
    if (this.labelVisible !== visible) {
      label.hidden = !visible;
      this.labelVisible = visible;
    }
    if (!visible) return;
    const px = (p.x + 1) * this.width / 2;
    const py = (1 - p.y) * this.height / 2;
    const x = px + 15 + label.offsetWidth < this.width ? px + 15 : px - label.offsetWidth - 15;
    label.style.transform = `translate(${Math.max(4, x)}px, ${Math.max(4, py - label.offsetHeight - 6)}px)`;
  }

  private drawable(): boolean {
    return !this.disposed && !document.hidden && !this.contextLost && !!this.width && !!this.height;
  }

  private queueDraw = (): void => {
    if (this.frame === null && this.drawable() && !this.options.isPlaying()) {
      this.frame = requestAnimationFrame(this.draw);
    }
  };

  private resize = (): void => {
    this.width = this.host.clientWidth;
    this.height = this.host.clientHeight;
    if (!this.drawable()) return;
    const ratio = Math.min(window.devicePixelRatio, 1.5);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(this.width, this.height, false);
    this.arc?.setResolution(this.width, this.height);
    this.marker.material.uniforms.uDpr.value = ratio;
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    if (this.autoFit) this.resetView();
    else this.draw();
  };

  private keyDown = (event: KeyboardEvent): void => {
    if (event.ctrlKey || event.altKey || event.metaKey || this.contextLost) return;
    this.orbit.setFromVector3(this.offset.subVectors(this.camera.position, this.controls.target));
    switch (event.key) {
      case 'ArrowLeft': this.orbit.theta += 0.12; break;
      case 'ArrowRight': this.orbit.theta -= 0.12; break;
      case 'ArrowUp': this.orbit.phi -= 0.12; break;
      case 'ArrowDown': this.orbit.phi += 0.12; break;
      case '+':
      case '=': this.orbit.radius *= 0.9; break;
      case '-': this.orbit.radius /= 0.9; break;
      default: return;
    }
    event.preventDefault();
    this.onOrbitStart();
    this.orbit.radius = clamp(this.orbit.radius, this.controls.minDistance, this.controls.maxDistance);
    this.camera.position.setFromSpherical(this.orbit.makeSafe()).add(this.controls.target);
    this.draw();
  };

  private onOrbitStart = (): void => { this.autoFit = false; };

  private onVisibility = (): void => {
    if (document.hidden && this.frame !== null) {
      cancelAnimationFrame(this.frame);
      this.frame = null;
    }
    if (!document.hidden) this.resize();
  };

  private onContextLost = (): void => {
    this.contextLost = true;
    this.options.label.hidden = true;
    this.labelVisible = false;
    this.options.onContextChange(true);
  };

  private onContextRestored = (): void => {
    this.contextLost = false;
    this.options.onContextChange(false);
    this.resize();
  };

  private disposeScene(): void {
    this.arc?.dispose();
    this.texture.dispose();
    for (const object of [this.globe, this.atmosphere, this.marker, this.tick]) {
      object.geometry.dispose();
      object.material.dispose();
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.controls.dispose();
    this.controls.removeEventListener('change', this.queueDraw);
    this.controls.removeEventListener('start', this.onOrbitStart);
    this.host.removeEventListener('keydown', this.keyDown);
    document.removeEventListener('visibilitychange', this.onVisibility);
    const canvas = this.renderer.domElement;
    canvas.removeEventListener('webglcontextlost', this.onContextLost);
    canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    canvas.remove();
    this.disposeScene();
    this.renderer.dispose();
  }
}
