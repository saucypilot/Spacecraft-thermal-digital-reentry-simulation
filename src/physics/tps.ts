import {
  ABLATOR_NODES,
  BACKFACE_LIMIT_K,
  BACKFACE_WARN_K,
  CHAR_DEPTH_SOFT_WIDTH,
  CHAR_K_FACTOR,
  CHAR_RHOC_FACTOR,
  INSULATION_NODES,
  INSULATION_PROPS,
  MATERIALS,
  SIGMA_SB,
  STRUCTURE_NODES,
  STRUCTURE_PROPS,
  TPS_INITIAL_TEMP,
} from './constants';
import type { MaterialId, TpsSeries } from './types';
import { clamp } from './units';

export interface TpsLayerConfig {
  material: MaterialId;
  ablatorThickness: number; // m
  insulationThickness: number; // m
  structureThickness: number; // m
  ablatorNodes?: number;
  insulationNodes?: number;
  structureNodes?: number;
}

export interface TpsStepResult {
  surfaceTemp: number; // K (node 0)
  backfaceTemp: number; // K (last node)
  recession: number; // m (cumulative, <= d_a)
  charDepth: number; // m (= min(recession, d_a))
  remainingAblator: number; // m (>= 0)
  qAbl: number; // W/m^2 mean ablation heat sink over the step
  qRadLoss: number; // W/m^2 surface radiative loss at end of step
  ablating: boolean; // T_0 >= T_abl - 1 K && q_abl > 0
  clamped: boolean; // node 0 was pinned at T_abl during the step
}

/** Thomas algorithm workspace (avoids per-solve allocations). */
export interface TridiagonalWorkspace {
  cStar: Float64Array;
  dStar: Float64Array;
}

export function createTridiagonalWorkspace(n: number): TridiagonalWorkspace {
  return { cStar: new Float64Array(n), dStar: new Float64Array(n) };
}

/** In-place Thomas solve of a tridiagonal system; writes solution into `out`. */
export function solveTridiagonal(
  sub: Float64Array,
  diag: Float64Array,
  sup: Float64Array,
  rhs: Float64Array,
  out: Float64Array,
  n: number = diag.length,
  ws?: TridiagonalWorkspace,
): Float64Array {
  const cStar = ws ? ws.cStar : new Float64Array(n);
  const dStar = ws ? ws.dStar : new Float64Array(n);

  cStar[0] = sup[0] / diag[0];
  dStar[0] = rhs[0] / diag[0];
  for (let i = 1; i < n; i++) {
    const m = diag[i] - sub[i] * cStar[i - 1];
    cStar[i] = i < n - 1 ? sup[i] / m : 0;
    dStar[i] = (rhs[i] - sub[i] * dStar[i - 1]) / m;
  }
  out[n - 1] = dStar[n - 1];
  for (let i = n - 2; i >= 0; i--) {
    out[i] = dStar[i] - cStar[i] * out[i + 1];
  }
  return out;
}

/**
 * Node-centered 1-D finite-volume TPS model (§4.6): backward Euler implicit time stepping,
 * Thomas tridiagonal solves, linearized surface radiation with 2 fixed-point iterations,
 * pinned ablation clamp at material T_ablate, char-property switching inside charDepth,
 * and adiabatic back face. Node coordinates x_i are reference (unrecessed) positions from
 * the pristine outer surface x=0 to the structure back face x=d_total.
 */
export class TpsModel {
  readonly material: MaterialId;
  readonly dA: number;
  readonly dIns: number;
  readonly dStruct: number;
  readonly dTotal: number;
  readonly nA: number;
  readonly nIns: number;
  readonly nStruct: number;
  readonly nLayers: [number, number, number];
  readonly n: number;

  readonly tAblate: number;
  readonly rhoA: number;
  readonly hEff: number;
  readonly emissivity: number;

  /** Reference node coordinates (m from pristine outer surface), ascending. */
  readonly position: Float64Array;
  /** Control-volume widths (m), sum = dTotal. */
  readonly width: Float64Array;
  /** Layer index per node: 0 ablator, 1 insulation, 2 structure. */
  readonly layerIndex: Uint8Array;
  /** Current nodal temperatures (K). */
  readonly temp: Float64Array;

  recession = 0; // m
  charDepth = 0; // m
  lastQAblation = 0; // W/m^2
  lastAblating = false;
  lastClamped = false;

  private readonly kNode: Float64Array;
  private readonly capNode: Float64Array;
  private readonly gFace: Float64Array; // conductance between node i and i+1 (length n-1)
  private readonly tWork: Float64Array;
  private readonly tPrevSub: Float64Array;
  private readonly tSnapshots: Float64Array[];
  private readonly sub: Float64Array;
  private readonly diag: Float64Array;
  private readonly sup: Float64Array;
  private readonly rhs: Float64Array;
  private readonly ws: TridiagonalWorkspace;
  private charDepthApplied = -1;

  constructor(cfg: TpsLayerConfig) {
    const mat = MATERIALS[cfg.material];
    this.material = cfg.material;
    this.dA = cfg.ablatorThickness;
    this.dIns = cfg.insulationThickness;
    this.dStruct = cfg.structureThickness;
    this.dTotal = this.dA + this.dIns + this.dStruct;
    this.nA = cfg.ablatorNodes ?? ABLATOR_NODES;
    this.nIns = cfg.insulationNodes ?? INSULATION_NODES;
    this.nStruct = cfg.structureNodes ?? STRUCTURE_NODES;
    this.nLayers = [this.nA, this.nIns, this.nStruct];
    this.n = this.nA + this.nIns + this.nStruct;

    this.tAblate = mat.tAblate;
    this.rhoA = mat.rho;
    this.hEff = mat.hEff;
    this.emissivity = mat.emissivity;

    this.position = new Float64Array(this.n);
    this.width = new Float64Array(this.n);
    this.layerIndex = new Uint8Array(this.n);
    this.temp = new Float64Array(this.n).fill(TPS_INITIAL_TEMP);

    const layerThick = [this.dA, this.dIns, this.dStruct];
    const layerCount = [this.nA, this.nIns, this.nStruct];
    let start = 0;
    let idx = 0;
    for (let l = 0; l < 3; l++) {
      const dx = layerThick[l] / layerCount[l];
      for (let j = 0; j < layerCount[l]; j++) {
        this.position[idx] = start + (j + 0.5) * dx;
        this.layerIndex[idx] = l;
        idx++;
      }
      start += layerThick[l];
    }

    // Faces: outer boundary at 0, midpoints between adjacent node centers, back face at dTotal
    for (let i = 0; i < this.n; i++) {
      const left = i === 0 ? 0 : 0.5 * (this.position[i - 1] + this.position[i]);
      const right =
        i === this.n - 1 ? this.dTotal : 0.5 * (this.position[i] + this.position[i + 1]);
      this.width[i] = right - left;
    }

    this.kNode = new Float64Array(this.n);
    this.capNode = new Float64Array(this.n);
    this.gFace = new Float64Array(Math.max(0, this.n - 1));
    this.tWork = new Float64Array(this.n);
    this.tPrevSub = new Float64Array(this.n);
    this.tSnapshots = Array.from({ length: 5 }, () => new Float64Array(this.n));
    this.sub = new Float64Array(this.n);
    this.diag = new Float64Array(this.n);
    this.sup = new Float64Array(this.n);
    this.rhs = new Float64Array(this.n);
    this.ws = createTridiagonalWorkspace(this.n);
    this.updateMaterialProperties();
  }

  get remainingAblator(): number {
    return Math.max(0, this.dA - this.recession);
  }

  get backfaceTemp(): number {
    return this.temp[this.n - 1];
  }

  get surfaceTemp(): number {
    return this.temp[0];
  }

  reset(): void {
    this.temp.fill(TPS_INITIAL_TEMP);
    this.recession = 0;
    this.charDepth = 0;
    this.lastQAblation = 0;
    this.lastAblating = false;
    this.lastClamped = false;
    this.charDepthApplied = -1;
    this.updateMaterialProperties();
  }

  /** Update k and rho*cp per node based on current charDepth (only recomputes when charDepth changes). */
  private updateMaterialProperties(): void {
    if (this.charDepthApplied === this.charDepth) return;
    this.charDepthApplied = this.charDepth;
    const mat = MATERIALS[this.material];
    for (let i = 0; i < this.n; i++) {
      const l = this.layerIndex[i];
      const isChar = this.position[i] < this.charDepth && l === 0;
      if (l === 0) {
        this.kNode[i] = isChar ? mat.k * CHAR_K_FACTOR : mat.k;
        this.capNode[i] = mat.rho * mat.cp * (isChar ? CHAR_RHOC_FACTOR : 1);
      } else if (l === 1) {
        this.kNode[i] = INSULATION_PROPS.k;
        this.capNode[i] = INSULATION_PROPS.rho * INSULATION_PROPS.cp;
      } else {
        this.kNode[i] = STRUCTURE_PROPS.k;
        this.capNode[i] = STRUCTURE_PROPS.rho * STRUCTURE_PROPS.cp;
      }
    }
    for (let i = 0; i < this.n - 1; i++) {
      const d = 0.5 * (this.position[i + 1] - this.position[i]);
      this.gFace[i] = 1 / (d / this.kNode[i] + d / this.kNode[i + 1]);
    }
  }

  /** Soft-front char fraction per node (§4.6 formula); 1 for removed material x_i < r. */
  charFraction(out?: Float32Array): Float32Array {
    const arr = out && out.length === this.n ? out : new Float32Array(this.n);
    for (let i = 0; i < this.n; i++) {
      const x = this.position[i];
      const frac = x < this.recession ? 1 : (this.charDepth - x) / CHAR_DEPTH_SOFT_WIDTH + 1;
      arr[i] = clamp(frac, 0, 1);
    }
    return arr;
  }

  /** Single implicit backward-Euler sub-step of duration dt under flux qIn. */
  private solveSubstep(dt: number, qIn: number): void {
    this.tPrevSub.set(this.temp);
    this.updateMaterialProperties();

    const rhoSigma = this.emissivity * SIGMA_SB;
    const tAbl = this.tAblate;
    let tp = this.temp[0];
    let clamped = false;

    for (let iter = 0; iter < 2; iter++) {
      for (let i = 0; i < this.n; i++) {
        const cd = (this.capNode[i] * this.width[i]) / dt;
        const gL = i > 0 ? this.gFace[i - 1] : 0;
        const gR = i < this.n - 1 ? this.gFace[i] : 0;
        this.sub[i] = i > 0 ? -gL : 0;
        this.sup[i] = i < this.n - 1 ? -gR : 0;
        this.diag[i] = cd + gL + gR;
        this.rhs[i] = cd * this.tPrevSub[i];
      }

      if (clamped) {
        // Identity row pin: T_0^{n+1} = T_abl
        this.sub[0] = 0;
        this.diag[0] = 1;
        this.sup[0] = 0;
        this.rhs[0] = tAbl;
      } else {
        const tp3 = tp * tp * tp;
        this.diag[0] += 4 * rhoSigma * tp3;
        this.rhs[0] += qIn + 3 * rhoSigma * tp3 * tp;
      }

      solveTridiagonal(this.sub, this.diag, this.sup, this.rhs, this.tWork, this.n, this.ws);

      if (!clamped && this.tWork[0] > tAbl) {
        clamped = true;
        // Immediately re-solve this fixed-point iteration with the pin applied
        this.sub[0] = 0;
        this.diag[0] = 1;
        this.sup[0] = 0;
        this.rhs[0] = tAbl;
        solveTridiagonal(this.sub, this.diag, this.sup, this.rhs, this.tWork, this.n, this.ws);
        tp = tAbl;
      } else {
        tp = clamped ? tAbl : this.tWork[0];
      }
      this.temp.set(this.tWork);
    }

    if (this.temp[0] > tAbl) this.temp[0] = tAbl;
    if (this.temp[0] < 0) this.temp[0] = 0;

    let qAbl = 0;
    if (clamped) {
      const radLoss = rhoSigma * tAbl ** 4;
      const condOut = this.gFace[0] * (this.temp[0] - this.temp[1]);
      qAbl = Math.max(0, qIn - radLoss - condOut);
    }

    if (qAbl > 0 && this.recession < this.dA) {
      const dr = Math.min(this.dA - this.recession, (qAbl * dt) / (this.rhoA * this.hEff));
      this.recession = clamp(this.recession + dr, 0, this.dA);
    }
    this.charDepth = Math.min(this.recession, this.dA);

    this.lastQAblation = qAbl;
    this.lastClamped = clamped;
    this.lastAblating = this.temp[0] >= tAbl - 1 && qAbl > 0;
  }

  /**
   * Advance TPS state by dt seconds under mean incident flux qIn (W/m^2).
   * Uses one dt step when well-behaved; sub-steps into 2 halves (up to depth 3)
   * when the surface temperature jump exceeds 350 K.
   */
  step(dt: number, qIn: number): TpsStepResult {
    const tBefore = this.tSnapshots[0];
    tBefore.set(this.temp);
    const recBefore = this.recession;

    this.solveSubstep(dt, qIn);
    if (Math.abs(this.temp[0] - tBefore[0]) > 350 && dt > 1e-4) {
      this.temp.set(tBefore);
      this.recession = recBefore;
      this.charDepth = Math.min(recBefore, this.dA);
      this.charDepthApplied = -1;
      this.advanceWithSubsteps(dt, qIn, 1);
    }

    return {
      surfaceTemp: this.temp[0],
      backfaceTemp: this.temp[this.n - 1],
      recession: this.recession,
      charDepth: this.charDepth,
      remainingAblator: this.remainingAblator,
      qAbl: this.lastQAblation,
      qRadLoss: this.emissivity * SIGMA_SB * this.temp[0] ** 4,
      ablating: this.lastAblating,
      clamped: this.lastClamped,
    };
  }

  private advanceWithSubsteps(dt: number, qIn: number, depth: number): void {
    const snap = this.tSnapshots[Math.min(depth, this.tSnapshots.length - 1)];
    snap.set(this.temp);
    const recBefore = this.recession;
    this.solveSubstep(dt, qIn);
    if (Math.abs(this.temp[0] - snap[0]) > 350 && depth < 4) {
      this.temp.set(snap);
      this.recession = recBefore;
      this.charDepth = Math.min(recBefore, this.dA);
      this.charDepthApplied = -1;
      this.advanceWithSubsteps(dt * 0.5, qIn, depth + 1);
      this.advanceWithSubsteps(dt * 0.5, qIn, depth + 1);
    }
  }

  exceedsBackfaceLimit(): boolean {
    return this.backfaceTemp >= BACKFACE_LIMIT_K;
  }

  exceedsBackfaceWarn(): boolean {
    return this.backfaceTemp >= BACKFACE_WARN_K;
  }
}

/** Build a TpsSeries container from collected snapshot arrays. */
export function buildTpsSeries(
  t: number[],
  temps: Float32Array[],
  chars: Float32Array[],
  position: Float64Array,
): TpsSeries {
  return {
    t: Float64Array.from(t),
    temp: temps,
    charFrac: chars,
    position: Float32Array.from(position),
  };
}
