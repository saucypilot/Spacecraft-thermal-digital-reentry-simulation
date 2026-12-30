import { shockStandoff } from './aero';
import {
  BACKFACE_LIMIT_K,
  BACKFACE_WARN_K,
  MARGIN_WARN_FRAC,
  N_PHI,
  N_THETA,
  OUTPUT_STEP,
  SIGMA_SB,
  SURFACE_STEP,
} from './constants';
import { computePeaks, detectEvents, resultBreached } from './events';
import { createSurfaceGrid, stagnationHeating } from './heating';
import { sanitizeScenario } from './presets';
import { integrateTrajectory } from './trajectory';
import { TpsModel, buildTpsSeries } from './tps';
import type { Scenario, SimulationResult } from './types';
import { smoothstep } from './units';

/**
 * Full reduced-order reentry simulation pipeline (pure, deterministic; safe to run in a Worker or tests):
 * US76 atmosphere -> RK4 3-DOF trajectory (dt = 0.1 s, sampled every 0.2 s) ->
 * Sutton-Graves + calibrated radiative heating & distributed surface flux ->
 * implicit 1-D TPS (stagnation) + per-cell local thermal/ablation state -> events & peaks.
 */
export function simulate(inputScenario: Scenario): SimulationResult {
  const tStart = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const scenario = sanitizeScenario(inputScenario);

  const { vehicle, tps: tpsCfg, entry } = scenario;
  const Rn = vehicle.noseRadius;
  const baseR = vehicle.baseRadius;
  const alphaRad = (entry.angleOfAttackDeg * Math.PI) / 180;

  const grid = createSurfaceGrid(Rn, baseR, N_THETA, N_PHI);
  const cellCount = grid.cellCount;

  const traj = integrateTrajectory(scenario);
  const samples = traj.samples;
  const N = samples.length;
  const outputStep = OUTPUT_STEP;

  const scalars: SimulationResult['scalars'] = {
    t: new Float64Array(N),
    altitude: new Float64Array(N),
    radius: new Float64Array(N),
    downrange: new Float64Array(N),
    velocity: new Float64Array(N),
    mach: new Float64Array(N),
    gamma: new Float64Array(N),
    bank: new Float64Array(N),
    dynamicPressure: new Float64Array(N),
    dragAccel: new Float64Array(N),
    totalG: new Float64Array(N),
    qConvStag: new Float64Array(N),
    qRadStag: new Float64Array(N),
    qTotalStag: new Float64Array(N),
    heatLoadStag: new Float64Array(N),
    surfaceTemp: new Float64Array(N),
    backfaceTemp: new Float64Array(N),
    recession: new Float64Array(N),
    charDepth: new Float64Array(N),
    remainingAblator: new Float64Array(N),
    massLoss: new Float64Array(N),
    shockStandoff: new Float64Array(N),
    density: new Float64Array(N),
    qLocalMax: new Float64Array(N),
  };

  // Pass 1: trajectory scalars and stagnation-point heating at each sample
  for (let k = 0; k < N; k++) {
    const s = samples[k];
    scalars.t[k] = s.t;
    scalars.altitude[k] = s.altitude;
    scalars.radius[k] = s.r;
    scalars.downrange[k] = s.downrange;
    scalars.velocity[k] = s.velocity;
    scalars.mach[k] = s.mach;
    scalars.gamma[k] = s.gamma;
    scalars.bank[k] = s.bank;
    scalars.dynamicPressure[k] = s.dynamicPressure;
    scalars.dragAccel[k] = s.dragAccel;
    scalars.totalG[k] = s.totalG;
    scalars.density[k] = s.density;
    scalars.shockStandoff[k] = shockStandoff(s.mach, Rn);

    const h = stagnationHeating(s.density, s.velocity, Rn, baseR, s.viscosity);
    scalars.qConvStag[k] = h.qConv;
    scalars.qRadStag[k] = h.qRad;
    scalars.qTotalStag[k] = h.qTotal;
  }

  // Pass 2: implicit 1-D stagnation TPS + per-cell local thermal/recession integration
  const tps = new TpsModel({
    material: tpsCfg.material,
    ablatorThickness: tpsCfg.ablatorThickness,
    insulationThickness: tpsCfg.insulationThickness,
    structureThickness: tpsCfg.structureThickness,
  });
  const emissivity = tps.emissivity;
  const tAbl = tps.tAblate;
  const rhoA = tps.rhoA;
  const hEff = tps.hEff;
  const epsSigma = emissivity * SIGMA_SB;
  const qRadAblFlux = epsSigma * tAbl * tAbl * tAbl * tAbl;
  const invEpsSigma = 1 / epsSigma;
  const tInit4 = 300 * 300 * 300 * 300;
  const qFloor = tInit4 * epsSigma;
  const charThresholdHigh = 0.88 * tAbl;
  const remainingAbl0 = tpsCfg.ablatorThickness;

  const nTh = grid.nTheta;
  const nPh = grid.nPhi;
  const cosTheta = grid.cosTheta;
  const sinTheta = grid.sinTheta;
  const cosPhi = grid.cosPhi;
  const uArr = grid.u;
  const fMaxNorm = grid.fMaxNorm;

  const locRec = new Float64Array(cellCount);
  const locLoad = new Float64Array(cellCount);
  const locChar = new Float64Array(cellCount);
  const locTemp = new Float32Array(cellCount);

  const snapStride = Math.max(1, Math.round(SURFACE_STEP / outputStep));
  const surfaceT: number[] = [];
  const surfaceFlux: Float32Array[] = [];
  const surfaceTemp: Float32Array[] = [];
  const surfaceRec: Float32Array[] = [];
  const surfaceChar: Float32Array[] = [];
  const surfaceLoad: Float32Array[] = [];
  const tpsT: number[] = [];
  const tpsTemp: Float32Array[] = [];
  const tpsChar: Float32Array[] = [];
  const tpsCharScratch = new Float32Array(tps.n);

  const ablatingFlags = new Uint8Array(N);

  const captureSnapshot = (k: number, qTotalCells: Float32Array) => {
    const t = scalars.t[k];
    surfaceT.push(t);
    surfaceFlux.push(Float32Array.from(qTotalCells));
    surfaceTemp.push(Float32Array.from(locTemp));
    surfaceRec.push(Float32Array.from(locRec));
    surfaceChar.push(Float32Array.from(locChar));
    surfaceLoad.push(Float32Array.from(locLoad));

    tpsT.push(t);
    tpsTemp.push(Float32Array.from(tps.temp));
    tps.charFraction(tpsCharScratch);
    tpsChar.push(Float32Array.from(tpsCharScratch));
  };

  const dAb = tpsCfg.ablatorThickness;
  const rhoHEff = rhoA * hEff;
  const cellArea = grid.cellArea;

  // Inline distributed flux field (§4.5) evaluated at sample k into qBuf (Float32Array(cellCount)).
  // Returns qLocalMax. Avoids Math.pow and per-cell function-call overhead.
  const cosA = Math.cos(alphaRad);
  const sinA = Math.sin(alphaRad);
  const evalFlux = (k: number, qBuf: Float32Array): number => {
    const convScale = scalars.qConvStag[k] * fMaxNorm;
    const radScale = scalars.qRadStag[k] > 0 ? scalars.qRadStag[k] : 0;
    let maxQ = 0;
    for (let ix = 0; ix < nTh; ix++) {
      const u = uArr[ix];
      const dEdge = (u - 0.93) / 0.07;
      const edge = 1 + 0.25 * Math.exp(-dEdge * dEdge);
      const cT = cosA * cosTheta[ix];
      const sT = sinA * sinTheta[ix];
      const baseConv = convScale * edge;
      const row = ix * nPh;
      for (let ip = 0; ip < nPh; ip++) {
        let c = cT + sT * cosPhi[ip];
        if (c < 0) c = 0;
        else if (c > 1) c = 1;
        const sqrtC = Math.sqrt(c);
        const qt = baseConv * (c * Math.sqrt(sqrtC)) + radScale * sqrtC;
        const idx = row + ip;
        qBuf[idx] = qt;
        if (qt > maxQ) maxQ = qt;
      }
    }
    return maxQ;
  };

  const fluxBufA = new Float32Array(cellCount);
  const fluxBufB = new Float32Array(cellCount);
  let fluxPrev = fluxBufA;
  let fluxNext = fluxBufB;

  // Initial state at t = 0
  scalars.surfaceTemp[0] = tps.surfaceTemp;
  scalars.backfaceTemp[0] = tps.backfaceTemp;
  scalars.recession[0] = 0;
  scalars.charDepth[0] = 0;
  scalars.remainingAblator[0] = remainingAbl0;
  scalars.massLoss[0] = 0;
  scalars.heatLoadStag[0] = 0;
  scalars.qLocalMax[0] = evalFlux(0, fluxPrev);
  for (let c = 0; c < cellCount; c++) {
    const q = fluxPrev[c];
    locTemp[c] = q <= qFloor ? 300 : Math.min(tAbl, Math.sqrt(Math.sqrt(q * invEpsSigma)));
  }
  captureSnapshot(0, fluxPrev);

  for (let k = 0; k < N - 1; k++) {
    const dt = outputStep;
    const qMaxNext = evalFlux(k + 1, fluxNext);
    scalars.qLocalMax[k + 1] = qMaxNext;

    const qStagAvg = 0.5 * (scalars.qTotalStag[k] + scalars.qTotalStag[k + 1]);
    scalars.heatLoadStag[k + 1] = scalars.heatLoadStag[k] + qStagAvg * dt;

    const res = tps.step(dt, qStagAvg);
    scalars.surfaceTemp[k + 1] = res.surfaceTemp;
    scalars.backfaceTemp[k + 1] = res.backfaceTemp;
    scalars.recession[k + 1] = res.recession;
    scalars.charDepth[k + 1] = res.charDepth;
    scalars.remainingAblator[k + 1] = res.remainingAblator;
    ablatingFlags[k + 1] = res.ablating ? 1 : 0;

    let dMass = 0;
    for (let c = 0; c < cellCount; c++) {
      const qNext = fluxNext[c];
      const qLocalAvg = 0.5 * (fluxPrev[c] + qNext);
      locLoad[c] += qLocalAvg * dt;
      let rec = locRec[c];
      if (qLocalAvg > qRadAblFlux && rec < dAb) {
        const dr = ((qLocalAvg - qRadAblFlux) / rhoHEff) * dt;
        const room = dAb - rec;
        const applied = dr < room ? dr : room;
        rec += applied;
        dMass += applied * cellArea[c];
      }
      locRec[c] = rec;

      const tEq = qNext <= qFloor ? 300 : Math.sqrt(Math.sqrt(qNext * invEpsSigma));
      locTemp[c] = tEq > tAbl ? tAbl : tEq;
      // Local char visualization proxy (monotonic): thermal pyrolysis soak + local recession
      const charThermal = smoothstep(650, charThresholdHigh, tEq);
      const charRec = rec / 0.004;
      const prevChar = locChar[c];
      const nextChar = charThermal > prevChar ? charThermal : prevChar;
      locChar[c] = (charRec > nextChar ? charRec : nextChar) < 1 ? (charRec > nextChar ? charRec : nextChar) : 1;
    }
    scalars.massLoss[k + 1] = scalars.massLoss[k] + dMass * rhoA;

    if ((k + 1) % snapStride === 0 || k + 1 === N - 1) {
      captureSnapshot(k + 1, fluxNext);
    }

    const tmp = fluxPrev;
    fluxPrev = fluxNext;
    fluxNext = tmp;
  }

  const events = detectEvents({
    scalars,
    ablatorThickness: tpsCfg.ablatorThickness,
    ablating: ablatingFlags,
  });
  const peaks = computePeaks(scalars);
  const breached = resultBreached(scalars);

  const tEnd = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const duration = scalars.t.length > 0 ? scalars.t[scalars.t.length - 1] : 0;

  return {
    scenario,
    meta: {
      duration,
      outputStep: OUTPUT_STEP,
      surfaceStep: SURFACE_STEP,
      nodes: tps.n,
      nTheta: grid.nTheta,
      nPhi: grid.nPhi,
      nLayers: [tps.nA, tps.nIns, tps.nStruct],
    },
    scalars,
    ablating: ablatingFlags,
    surface: {
      t: Float64Array.from(surfaceT),
      flux: surfaceFlux,
      temp: surfaceTemp,
      recession: surfaceRec,
      char: surfaceChar,
      load: surfaceLoad,
    },
    tps: buildTpsSeries(tpsT, tpsTemp, tpsChar, tps.position),
    events,
    peaks,
    limits: {
      backfaceWarnK: BACKFACE_WARN_K,
      backfaceLimitK: BACKFACE_LIMIT_K,
      marginWarnFrac: MARGIN_WARN_FRAC,
    },
    summary: {
      status: breached ? 'breached' : 'ok',
      wallMs: tEnd - tStart,
    },
  };
}
