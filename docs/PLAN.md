# REENTRY — Spacecraft Thermal Digital Twin · Build Plan & Working Spec

> **Purpose of this file.** Single source of truth for the build. If context is lost or a new session/agent picks up the work: read this file first, check the **Progress Log** at the bottom, and resume at the first unchecked phase in **Delivery Phases**. Keep this file updated as decisions change or phases complete.

- Repo: `C:\Users\duria\OneDrive\Documents\GitHub\Spacecraft-thermal-digital-reentry-simulation` (branch `main`)
- Planned app id / product name: `com.reentry.desktop` / **REENTRY**
- Last updated: 2026-12-30 (Phase 7 implemented, packaged, verified, and independently reviewed)

---

## 1. Product summary

REENTRY is a cross-platform desktop app that simulates atmospheric reentry of a blunt-body capsule along a flight trajectory and visualizes the bow shock, surface heating, and estimated heat-shield degradation as a live, scrubbable "digital twin".

**Confirmed decisions (from planning Q&A)**

| Topic | Decision |
|---|---|
| Platforms | Cross-platform Electron app: Windows + macOS + Linux packaging configured; only Windows can be verified on this machine |
| Physics scope | Reduced-order Earth capsule (blunt body), validated engineering correlations, deterministic and fast |
| Visual style | Scientific dark cockpit |
| Layout | Three synchronized screens: **left** close-up of capsule + thermal effects, **middle** Earth globe + trajectory, **right** thermal data & telemetry. Top bar, bottom timeline, slide-over **Mission setup** drawer |
| Middle view | 3D globe + trajectory arc (travelled vs remaining), capsule marker, camera follow/orbit, scale toggle |
| Config UI | Slide-over drawer opened from top bar; three screens stay dominant; individual panels can be maximized |

**Explicit non-goals for v1:** CFD, 6-DOF attitude dynamics, planetary (Mars) atmospheres, multiple vehicle shapes, flight certification, code signing, auto-update.

---

## 2. Verification log (done 2026-12-27, before implementation)

All spikes ran in a throwaway folder `C:\Users\duria\AppData\Local\Temp\opencode\reentry-spike` (not part of the repo). Evidence copies: `docs/verification/`.

**Host:** Windows 10.0.26200 (x64), Node v26.15.1, npm 11.21.3, git 2.56.1, Intel UHD Graphics (ANGLE/D3D11), 360 GB free. No Python, no Rust, no .NET SDK. npm registry + GitHub releases reachable.

| Check | Result |
|---|---|
| `npm install` (Electron + Vite + React + Three + TS) | 38 packages in ~18 s |
| Electron runtime | **45.8.2** (Chromium 156.0.8078.159, Node 24.24.0, V8 15.6). Binary download in first `electron .` run worked |
| Vite 8.4.6 build (`base: './'`, React 19, Three 0.188) | Works (rolldown; only chunk-size warning). Build ~0.2–0.4 s |
| WebGL in Electron | **WebGL 2.0** on real GPU: `ANGLE (Intel, Intel(R) UHD Graphics (0x0000A721) Direct3D11 vs_5_0 ps_5_0, D3D11)`, DPR 1.25 on host. Three r188 rendered non-black pixels (verified via `readPixels` + screenshot) |
| **Two simultaneous WebGL viewports** | Both canvases on same GPU render fine. 120 frames in 2071.5 ms → **58 fps** (vsync-bound) at 891×978 px each with `setPixelRatio(min(dpr, 1.5))` and 16k-tri materials. Caveat: rAF stalls when the window is hidden/occluded; window must be visible & focused for benchmarks |
| **Module Web Worker** (`new Worker(new URL('./worker.ts', import.meta.url), {type:'module'})`) | Works in dev from `file://` **and inside packaged asar** (`doubled: 42`, no error). Renders fine with `sandbox: true, contextIsolation: true` |
| TypeScript | **7.1.2** (`tsc --noEmit`) runs; spike errors were only missing `@types/*` that the spike intentionally didn't install |
| Vitest | 5.1.2 runs TS tests (1 file, 1.24 s) |
| electron-builder 26.18.0 | `--win --dir` works; packaged `ReentrySpike.exe` launched and rendered WebGL + worker correctly (exit 0). Full NSIS installer built: 123.7 MB, signing skipped (no cert), default icon (expected) |
| Not verifiable here | macOS dmg / Linux AppImage+deb builds and any code-signing/notarization (must be done on those hosts / with certs) |

**Pinned dependency versions (verified together):**

```
dependencies:    react 19.3.1 · react-dom 19.3.1 · three 0.188.0 · zustand 5.1.1
devDependencies: electron 45.8.2 · electron-builder 26.18.0 · vite 8.4.6 · @vitejs/plugin-react 6.4.0
                 typescript 7.1.2 · vitest 5.1.2 · @types/react 19.3.4 · @types/react-dom 19.3.0
                 @types/three 0.188.0 · @types/node ^24 (matches Electron's embedded Node 24)
```

Fallbacks if an unforeseen incompatibility appears: TypeScript 6.x/5.9.x; Vite 7.x. No native npm modules are used (keeps cross-platform packaging trivial).

---

## 3. Architecture

### 3.1 Process model

- **Electron main** (`electron/main.ts` → compiled to `dist-electron/main.js`, CommonJS): creates `BrowserWindow` 1440×900 (min 1180×720, `backgroundColor #04060a`, `autoHideMenuBar`, `sandbox: true`, `contextIsolation: true`, no nodeIntegration). Loads `dist/index.html` in production or `VITE_DEV_SERVER_URL` in dev. Owns file dialogs, menus, E2E smoke harness (`REENTRY_E2E=1`).
- **Preload** (`electron/preload.ts` → `dist-electron/preload.js`): `contextBridge.exposeInMainWorld('reentry', {...})` — save/open text files, app info. No raw ipcRenderer exposure.
- **Renderer** (`src/`): React 19 + TypeScript UI, zustand store, two imperative Three.js renderers, one physics Web Worker.
- **Worker** (`src/physics/worker.ts`): bundles with Vite as a module worker via `new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })` (verified packaged). Receives a `Scenario` (structured clone), returns a `SimulationResult` whose numeric arrays are **columnar typed arrays** transferred zero-copy.

Package.json has **no** `"type": "module"` (Electron main is CJS after tsc). Vite config is `vite.config.ts`; ESM scripts use `.mjs`.

### 3.2 Data flow

```
Scenario ──(postMessage)──▶ Web Worker: simulate(scenario)
                              atmosphere → RK4 trajectory (0.1 s steps)
                              → heating & surface field → implicit 1-D TPS
                              → events ──▶ SimulationResult (columnar arrays)
SimulationResult ──▶ zustand store ──▶ PlaybackEngine (single rAF clock)
                                         ├─ viewport rAF loops (read engine.time, no React re-render)
                                         └─ throttled React updates (~20 Hz) for telemetry/charts/timeline
```

- Parameter edits in the drawer are applied explicitly ("Apply & re-run") → debounce-free single recompute, restart at t=0, autoplay. Typical compute target < 200 ms.
- Playback speed is **mission-relative**: `1×` = full flight in 60 s; options `0.25×, 0.5×, 1×, 2×, 4×`. Dragging the timeline pauses; Space toggles play. Initial load autoplays from t=0.

### 3.3 Directory layout (target)

```
package.json  tsconfig.json  tsconfig.electron.json  vite.config.ts  electron-builder.yml
index.html  .gitignore  README.md  docs/PLAN.md  docs/verification/*
scripts/dev.mjs  scripts/smoke.mjs  scripts/make-icons.mjs
build/icon.png (generated)  assets/earth_day.jpg (optional, NASA public domain)
electron/main.ts  electron/preload.ts
src/main.tsx  src/App.tsx  src/styles/*.css  src/assets/*
src/state/store.ts  src/state/playback.ts  src/state/selectors.ts
src/physics/{constants,units,types,atmosphere,aero,heating,trajectory,tps,events,presets,simulate,worker}.ts
src/viz/{CloseupRenderer,EarthRenderer,shaders,geometry,globeTexture,labels}.ts
src/ui/{TopBar,MissionDrawer,CloseupViewport,EarthViewport,TelemetryPanel,TPSProfile,
        Charts,Timeline,PanelHeader,RangeField,AlertBadge,Logo}.tsx
tests/{atmosphere,heating,trajectory,tps,simulate}.test.ts
```

### 3.4 Key data contracts (`src/physics/types.ts`)

All physics is **SI internally** (m, s, kg, K, W/m², Pa, J). UI converts for display. All angles in radians internally except scenario/display fields explicitly suffixed `Deg`.

```ts
type MaterialId = 'avcoat' | 'pica' | 'carbon-phenolic';
type PresetId = 'apollo-lunar' | 'leo-return' | 'skip-entry';

interface Scenario {
  name: string;
  preset: PresetId;
  entry: {
    altitude: number;            // m (initial), e.g. 120e3
    velocity: number;            // m/s
    flightPathAngleDeg: number;  // negative = descending
    latitudeDeg: number; longitudeDeg: number; headingDeg: number; // globe track
    bankAngleDeg: number;        // 0..180 lift tilt (cos -> vertical)
    bankSchedule?: { t: number; bankDeg: number }[]; // optional, overrides bankAngleDeg
    angleOfAttackDeg: number;    // drives windward heat-map asymmetry
  };
  vehicle: {
    mass: number;                // kg
    noseRadius: number;          // m (spherical-cap radius of heat shield)
    baseRadius: number;          // m (<= 0.95 * noseRadius)
    ldRatio: number;             // hypersonic L/D used for lift
    cdHypersonic: number;        // ~1.45
    cdSubsonic: number;          // ~0.95
  };
  tps: {
    material: MaterialId;
    ablatorThickness: number;    // m
    insulationThickness: number; // m
    structureThickness: number;  // m (fixed 0.012 for v1)
  };
  stopAltitude?: number;         // m, default 10e3
  maxTime?: number;              // s, default 1500
}

interface SimEvent { type: string; label: string; t: number; value?: number; unit?: string; severity: 'info' | 'heat' | 'warn' | 'danger'; }

interface SimulationResult {
  scenario: Scenario;
  meta: { duration: number; outputStep: number; surfaceStep: number; nodes: number; nTheta: number; nPhi: number; nLayers: [number, number, number] };
  // columnar scalar series (length N), sampled every outputStep (0.2 s)
  scalars: {
    t: Float64Array; altitude: Float64Array; radius: Float64Array; downrange: Float64Array;
    velocity: Float64Array; mach: Float64Array; gamma: Float64Array; bank: Float64Array;
    dynamicPressure: Float64Array; dragAccel: Float64Array; totalG: Float64Array;
    qConvStag: Float64Array; qRadStag: Float64Array; qTotalStag: Float64Array;
    heatLoadStag: Float64Array; surfaceTemp: Float64Array; backfaceTemp: Float64Array;
    recession: Float64Array; charDepth: Float64Array; remainingAblator: Float64Array;
    massLoss: Float64Array; shockStandoff: Float64Array; density: Float64Array;
    qLocalMax: Float64Array; // hottest local flux anywhere on the shield
  };
  // surface snapshots every surfaceStep (1 s): [snap][cell], cell index = ix * nPhi + iphi
  surface: { t: Float64Array; flux: Float32Array[]; temp: Float32Array[]; recession: Float32Array[]; char: Float32Array[]; load: Float32Array[] };
  // TPS through-thickness profile every surfaceStep: [snap][node]
  tps: { t: Float64Array; temp: Float32Array[]; charFrac: Float32Array[]; position: Float32Array };
  events: SimEvent[];
  peaks: { qTotal: number; heatLoad: number; g: number; qDynamic: number; backfaceTemp: number; recession: number; massLoss: number };
  limits: { backfaceWarnK: 450; backfaceLimitK: 500; marginWarnFrac: 0.25 };
  summary: { status: 'ok' | 'breached'; wallMs: number };
}
```

Helper functions: `sampleScalars(result, t, out)`, `sampleSurface(result, t, outFlux, outTemp, outRecession, outChar, outLoad)` (linear interpolation between snapshots), `sampleTps(result, t, outTemp, outChar)`. Surface cell grid: `ix ∈ [0, nTheta)` rings from stagnation (`u=(ix+0.5)/nTheta`) to shoulder; `iphi ∈ [0, nPhi)` azimuth, `nTheta=20`, `nPhi=36` (720 cells).

---

## 4. Physics model specification

> In-app disclaimer (About/footer + README): reduced-order engineering correlations for visualization, education and trade studies — not certified CFD or flight-qualified thermal analysis. Every empirical coefficient lives in `src/physics/constants.ts` with a comment and unit test coverage.

### 4.1 Constants / units (`constants.ts`, `units.ts`)

`G0=9.80665`, `R_EARTH=6371000`, `MU_EARTH=3.986004418e14`, `R_AIR=287.05287`, `GAMMA_AIR=1.4`, `SIGMA_SB=5.670374419e-8`, `K_SUTTON_GRAVES=1.7415e-4` (W/m² with kg/m³, m, m/s), `R0_US76=6356.766e3` (geopotential reference radius). Helpers: `fmt`, `toKm`, `qToWcm2`, `mjPerM2`.

### 4.2 Atmosphere (`atmosphere.ts`) — US Standard Atmosphere 1976 + tail

- Input: geometric altitude `z` (m). Convert to geopotential `H = R0*z/(R0+z)`. Layers: `(H_b km, L_b K/km, T_b K, P_b Pa)` = `(0,-6.5,288.15,101325) (11,0,216.65,22632.06) (20,1.0,216.65,5474.889) (32,2.8,228.65,868.0187) (47,0,270.65,110.9063) (51,-2.8,270.65,66.93887) (71,-2.0,214.65,3.956420)`; layer 7 base 84.852 km, T=186.946 K, P=0.3734 Pa.
- `T = T_b + L*(H−H_b)` (isothermal if L=0); `P = P_b*(T_b/T)^(g0/(L*R))` or `P_b*exp(−g0*(H−H_b)/(R*T))`; `ρ = P/(R*T)`; `a = sqrt(γRT)`; viscosity Sutherland `μ = 1.458e-6*T^1.5/(T+110.4)`.
- Above 86 km: exponential tail from `(ρ86, T86≈188.9 K)` with scale height 7 km: `ρ = ρ86*exp(−(z−86e3)/7000)`, `T → lerp` toward 200 K, `P = ρRT`. Monotonic density through 150 km. Clamp input to 0..150 km.
- Tests: T/P/ρ at 0, 11, 20, 32, 47, 51, 71 km vs US76 tables (T ±0.5 K, P/ρ ±0.5%); continuity at layer boundaries; density monotonic decreasing.

### 4.3 Trajectory (`trajectory.ts`) — planar 3-DOF over spherical non-rotating Earth

State `[r, θ, V, γ]`; `θ` = downrange angle from entry point (rad), `r = R_E + z`.
```
dr/dt = V sinγ
dθ/dt = V cosγ / r
dV/dt = −D/m − (MU/r²) sinγ
dγ/dt = L cosσ/(m V) + (V/r − MU/(r² V)) cosγ
```
(standard planar lifting-entry equations; `σ` = bank angle). RK4, fixed `dt = 0.1 s`, terminate at `z ≤ 10 km`, `V < 180 m/s`, or `t ≥ 1500 s`. Horizontal lift component intentionally dropped in v1 (documented limitation; ground track is the ballistic great circle from `θ`).

- **Aerodynamics** (`aero.ts`): reference area `S = π·baseRadius²`; `q̄ = 0.5ρV²`; `D = q̄·S·CD(M)`; `L = D·(L/D)` (with `CL = (L/D)·CD`); `CD(M) = cdSub + (cdHyp−cdSub)·smoothstep(0.8, 5.0, M)`. Load factor `n = |a_drag + a_lift|/g0` where `a_drag = −D/m·v̂`, `a_lift` perpendicular; also record `axialG = D/(m·g0)`.
- **Bank schedule**: if `bankSchedule` present, piecewise-constant in time; `σ = 0 → full lift up`, `σ = 180° → lift down`; else constant `bankAngleDeg`.
- **Derived**: Mach, `q̄`, `α` from scenario (constant trim angle), ground track via great-circle from `(lat0, lon0, heading0)` at arc distance `s = R_E·θ`:
  `lat2 = asin(sin lat0 cos δ + cos lat0 sin δ cos ψ)`, `lon2 = lon0 + atan2(sin ψ sin δ cos lat0, cos δ − sin lat0 sin lat2)`, `δ = s/R_E`.
- Outputs sampled every `0.2 s` (linear interpolation of state at output times), total heat load integrated with trapezoid.

### 4.4 Stagnation-point heating (`heating.ts`)

- **Convective (Sutton–Graves)**: `q_conv,s = 1.7415e-4 · sqrt(ρ / Rn) · V³` [W/m²]. Turbulent augmentation factor `f_turb = 1 + 0.6·smoothstep(5.0, 6.5, log10(Re_L))`, `Re_L = ρVL/μ`, `L = 2·baseRadius`; applied to the *distributed* convective field or stagnation? Apply to both but document as engineering tuning (Re computed with boundary-layer-edge density approximated by post-shock compression factor 1.2). Keep toggle-free; it only matters late in entry.
- **Radiative**: empirical Tauber–Sutton-style power law `q_rad,s = C_r · Rn^a · ρ^b · V^c` with `a=1.0, b=1.22, c=8.5`. `C_r` is **calibrated in code** so the reference case `(Rn=4.69 m, ρ=2.0e-4 kg/m³, V=11000 m/s)` gives `q_rad = 0.20 × q_conv` (≈ 3.0e5 W/m²; `q_conv` there is ≈ 1.51e6 W/m²), and `q_rad` is forced to 0 when `q_rad < 0.01·q_conv` (negligible at low speed). The calibration constant is derived in `constants.ts` with a unit test asserting the calibration point. Radiative heating is an approximation; caveat in README and UI "i" tooltip.
- Total stagnation flux `q_total,s = q_conv,s + q_rad,s`; `qLocalMax` = max over surface cells; peak events use `q_total,s`.
- Event times: peak heating = argmax `q_total,s`; peak deceleration = argmax `|dV/dt|/g0` (total g); max dynamic pressure = argmax `q̄`.

### 4.5 Surface distribution (`heating.ts`)

Heat shield = spherical cap of radius `Rn`, half-angle `θ_c = asin(baseRadius / Rn)`, area `A = 2π·Rn²·(1−cos θ_c)`, area weight per cell `dA = A/(nTheta·nPhi)` (uniform in `u=θ/θ_c`, `φ`; precompute per-cell `sinθ` area weight for accuracy: `dA ∝ sinθ`).

For cell `(u, φ)`: `θ = u·θ_c`; windward azimuth `φ=0`; with angle of attack `α`:
`c = cosα·cosθ + sinα·sinθ·cosφ` (effective incidence cosine; stagnation shifts windward by α), `c = clamp(c, 0, 1)`.
- Pressure-style local factor: `f_p = c²` (modified Newtonian `Cp = Cp_max·cos²`).
- Convective shaping: `f_conv = f_p^0.625 · f_edge`, where `f_edge = 1 + 0.25·exp(−((u−0.93)/0.07)²)` (shoulder-heating shaping, engineering approximation). `q_conv(θ,φ) = q_conv,s · f_max_norm · f_conv` where `f_max_norm` normalizes so the maximum over cells equals `q_conv,s` at `α=0` (so stagnation point stays the Sutton–Graves anchor).
- Radiative shaping: `q_rad(θ,φ) = q_rad,s · c^0.5` (shock layer radiation reaches most of the forebody).
- Local total `q = q_conv + q_rad`.

### 4.6 TPS thermal response & ablation (`tps.ts`)

**Layers (node-centered 1-D finite volume, implicit backward Euler, Thomas algorithm):**

| Layer | Nodes | Default thickness | Role |
|---|---|---|---|
| Ablator | 24 | scenario (`ablatorThickness`, default 30 mm) | charring/ablating outer shield |
| Insulation | 8 | 10 mm | thermal barrier |
| Structure | 5 | 12 mm (aluminium) | back-face temperature monitored |

- Grid: node coordinates from `x=0` (outer surface) to `x=d_total`; face conductance harmonic mean of `k`; node control-volume widths = half distance to neighbours. Initial temperature 300 K. Back face adiabatic (conservative).
- Each implicit step (one per output interval, 0.2 s; sub-step into 2 × 0.1 s if solver residual test requires) solves:
  `C_i (T_i^{n+1} − T_i^n)/Δt = G_{i−1/2}(T_{i−1}^{n+1} − T_i^{n+1}) + G_{i+1/2}(T_{i+1}^{n+1} − T_i^{n+1})`, with surface node (`i=0`) additionally: `+ q_in − εσ(T_0^{n+1})⁴` and ablation sink. Radiation linearized: `T⁴ ≈ T_p⁴ + 4T_p³(T − T_p)` with `T_p = T_0^n` (2 fixed-point iterations per step: solve, update `T_p`, re-solve).
- **Ablation clamp:** if the unconstrained surface temperature `T_0 > T_abl` (= material `T_ablate`), pin node 0 to `T_abl` (identity row in the tridiagonal system — Thomas elimination handles this exactly), solve for interior, then `q_abl = max(0, q_in − εσT_abl⁴ − G_{1/2}(T_0 − T_1))`. Recession increment `Δr = q_abl·Δt/(ρ_a·h_eff)`; `r += Δr`; clamp `r ≤ d_a`. Ablation "active" flag when `T_0 ≥ T_abl − 1 K` with `q_abl > 0`.
- **Char:** `charDepth = min(r, d_a)`; nodes with `x < charDepth` use char properties (`k_char = 1.6k`, `ρc_char = 0.6ρc`). Char fraction for visualization/TPS profile: `charFrac_i = clamp((charDepth − x_i)/2mm + 1, 0, 1)` (soft front 2 mm wide), 1 for removed material (`x_i < r`).
- **Local (non-stagnation) surface state**, computed per cell at every output step from local flux at that time: equilibrium `T_s = min(T_abl, (q_local/(εσ))^0.25)`; local recession rate `max(0, q_local − εσT_abl⁴)/(ρ_a·h_eff)` when `q_local > εσT_abl⁴`, integrated into per-cell `recession` and `load = ∫q_local dt`. Snapshots (T, q, recession, charFrac, load) stored every 1 s. Stagnation values (from the 1-D solver) drive `scalars.surfaceTemp`, `scalars.recession`, `scalars.backfaceTemp`, `scalars.remainingAblator`, and the TPS profile.
- **Mass loss** = `Σ_cells recession_cell · ρ_a · dA_cell` (kg). Margins: `remainingFrac = 1 − r/d_a`.

**Material presets (`MATERIALS` in `constants.ts`; representative literature-scale values, not allowables):**

| id | label | ρ (kg/m³) | k (W/m·K) | cp (J/kg·K) | ε | T_ablate (K) | h_eff (MJ/kg) | default thickness |
|---|---|---|---|---|---|---|---|---|
| avcoat | Avcoat-like charring ablator | 560 | 0.26 | 1600 | 0.90 | 1800 | 25 | 30 mm |
| pica | PICA-like low-density ablator | 270 | 0.06 | 1500 | 0.90 | 1700 | 28 | 50 mm |
| carbon-phenolic | Carbon-phenolic | 1450 | 0.55 | 1300 | 0.85 | 2250 | 35 | 24 mm |

**Phase 2 calibration:** these `T_ablate` values are *effective charring-ablation surface clamps*, not certified material limits or carbon-sublimation temperatures. The originally proposed 3000/3300/3500 K values radiated more heat (`εσT⁴`) than the nominal LEO/Apollo incident flux and produced zero recession, contradicting §4.8. The clamp and recession equations remain unchanged. Carbon-phenolic need not ablate on the low-energy LEO case.

Insulation: ρ=140, k=0.05, cp=1100, ε=0.85. Structure: ρ=2700, k=160, cp=900, ε=0.85. Char properties from ablator as above. Initial temperature 300 K.

**Limits (fixed v1):** back-face warn 450 K / limit 500 K; ablator remaining warn < 25 % / breach at ≤ 0 %.

### 4.7 Events (`events.ts`)

Emitted in time order: `entry-interface` (t=0, info), `peak-heating` (heat), `peak-deceleration` (info), `max-dynamic-pressure` (info), `ablation-onset` (warn; first step with clamp active), `backface-warning` / `backface-limit` (warn/danger; first crossing), `margin-warning` / `shield-breach` (warn/danger; remaining ablator ≤ 25 % / ≤ 0), `drogue-deploy` (info; final time). Timeline shows: entry, peak heating, max q̄, peak deceleration, ablation onset, drogue + any warn/danger events.

### 4.8 Presets (`presets.ts`) — initial values, tuned in Phase 2 against sanity ranges

| id | label | V₀ (m/s) | γ₀ (°) | altitude | mass | Rn / base radius | L/D | bank | α | TPS |
|---|---|---|---|---|---|---|---|---|---|---|
| apollo-lunar | Apollo lunar return | 11000 | −6.2 | 120 km | 5400 kg | 4.69 m / 1.95 m | 0.35 | 60° | 8° | Avcoat 30 mm |
| leo-return | LEO station return | 7600 | −0.55 | 120 km | 8000 kg | 4.0 m / 1.80 m | 0.25 | 0° | 3° | Avcoat 25 mm |
| skip-entry | Lifting skip entry | 11000 | −5.55 | 122 km | 5500 kg | 4.2 m / 1.85 m | 0.40 | 70° at 0 s → 5° at 23 s → 85° at 42 s | 8° | Avcoat 34 mm |

Entry sites (lat, lon, heading): apollo-lunar `(15°, −155°, 55°)`; leo-return `(5°, −120°, 70°)`; skip-entry `(20°, −165°, 60°)`.

Tuning targets (asserted as broad ranges in tests, not exact values):
- apollo-lunar: duration 350–900 s, peak stagnation flux 1.5–5 MW/m², peak g 4–10, peak q̄ 20–80 kPa, recession > 0, no breach, back-face stays < 500 K with 30 mm Avcoat.
- leo-return: duration 700–1500 s, peak flux 0.3–1.5 MW/m², peak g 2.5–5, recession > 0.
- skip-entry: first dip below 80 km, altitude rebound ≥ 5 km, then final descent to 10 km; if a convincing rebound cannot be tuned, rename to "Lifting entry (bank reversal)" and change the test to assert bank-phase ordering only (record decision here).

---

## 5. UI / UX specification

### 5.1 Layout

```
┌───────────────────────────────────────────────────────────────────────────────┐
│ TopBar (56 px): ◢ REENTRY  tagline | preset select | [Mission setup ▸] |       │
│                 transport (restart · play/pause · speed) | Export CSV ·        │
│                 Save · Load · About                                           │
├──────────────────────────┬────────────────────────┬───────────────────────────┤
│ LEFT  1.15fr             │ MIDDLE  1fr            │ RIGHT  1.05fr             │
│ Close-up 3D viewport     │ Earth 3D viewport      │ Thermal & Telemetry       │
│ (Flexible)               │ (Flexible)             │ (scrollable column)       │
├──────────────────────────┴────────────────────────┴───────────────────────────┤
│ Timeline (96 px): play/pause · scrubber with heat-pulse backdrop + event      │
│ markers · time readout T+mm:ss.s / total · speed                              │
└───────────────────────────────────────────────────────────────────────────────┘
Slide-over: MissionDrawer (400 px, right, overlays right column, backdrop dim)
Maximize: each panel header has a maximize button → panel fills the main area
```

- Column min widths: left 360 px, middle 320 px, right 360 px; grid gap 1 px hairline borders. Window min 1180×720.
- At widths < 1300 px hide non-essential panel subtitles; right panel scrolls vertically (thin styled scrollbar).
- Status overlays: "Recomputing trajectory…" spinner over the main area while the worker runs (if > 120 ms); error banner with message + "Reset to preset" on failure.

### 5.2 Design tokens (`src/styles/tokens.css`)

```
--bg-0:#04060a  --bg-1:#070b12  --bg-2:#0b1220  --bg-3:#101a2b
--line:#182334  --line-strong:#24344b
--text:#e8eef7  --text-dim:#93a4bb  --text-faint:#5d6f87
--accent:#54d6ff  --accent-2:#8a7dff
--ok:#49e08b  --warn:#ffb547  --danger:#ff4d5e
thermal ramp: #1b0d12 → #5c0f1c (0.25) → #c42a17 (0.5) → #ff7b1c (0.7) → #ffd166 (0.87) → #fff8e7 (1)
chart colors: convective #ff7b1c · radiative #b07dff · total #ffd166 · dynamic pressure #54d6ff
font UI: "Segoe UI", system-ui, sans-serif · data: "Cascadia Mono", Consolas, ui-monospace
```
Panel headers: uppercase 11 px letterspaced label + small colored status dot + tiny subtitle; numeric readouts use tabular-nums mono; thin 1 px borders, subtle inner gradient on cards, no glassmorphism blur (perf).

### 5.3 Shared components (`src/ui/`)

- `PanelHeader`: title, subtitle/status chip, maximize/restore button.
- `RangeField`: label + slider + numeric input (clamped, units), keyboard accessible.
- `Logo`: inline SVG delta/shield with heat gradient.
- Charts are **hand-written SVG** (no chart library): `Charts.tsx` renders the series polyline with downsampled points (≤ 300), current-time cursor line + dot, event ticks, hover readout. `TPSProfile.tsx` renders layered cross-section + temperature curve + char front + labels + limits.
- SVG icons inline (play, pause, restart, maximize, download, save, folder, close, info, flame).

### 5.4 Left — Close-up viewport (`CloseupViewport.tsx` + `CloseupRenderer.ts`)

- **Capsule geometry** (`geometry.ts`): heat shield = spherical cap of radius `Rn` and half-angle `θ_c` (lathe, 72 segments radial × 28 rings), shoulder ring, backshell cone from shoulder to ~0.62×base radius, aft body short cylinder + rounded aft cap, small RCS nubs optional. Forward axis = `−X`? Define flow from `+X` toward capsule (capsule nose points `+X`, velocity vector along `−X` visualised by streak flow from `+X` to `−X`). Capsule tilted by `α` about the Z axis (windward side up).
- **Heat-shield shader** (`shaders/heatShield.ts`): vertex attributes `aFlux` (W/m²), `aTemp` (K), `aRecession` (m), `aChar` (0..1), `aLoad` (MJ/m²) updated per frame from `sampleSurface`. Vertex displacement `−normal · min(recession · 8, 0.35·d_a)` (visual exaggeration, labeled "recession ×8" in HUD). Fragment: color from temperature ramp (300 K dark graphite → 900 K dull red → 1600 K orange → 2400 K yellow-orange → 3000 K white-hot), darken/matte toward charcoal by char fraction before glow, iso-flux contour lines from `aFlux` (contours at 0.25/0.5/1/2/4/8 ×10^k via smooth log bands, subtle cyan-white 25% opacity, only when `q > 0.05 MW/m²`), emissive intensity scales with `T_s`, slight Fresnel rim for form. `MeshStandardMaterial`-like lighting is not needed; use unlit custom shader with a fixed view-space rim term.
- **Bow shock** (`shaders/bowShock.ts`): detached curved shell ahead of the shield. Build as paraboloid/ellipsoid in capsule space: apex at `x_apex = x_stag + Δ` (ahead of nose), opening angle so the shock envelopes ~1.35× base radius; `Δ = 0.143·exp(3.24/M²)·Rn·k_body` (Billig sphere standoff; `k_body = 1.0`, documented). Mesh 64×32, additive blending, `depthWrite:false`, `side:DoubleSide`. Fragment: plasma emission color mapped from local temperature estimate (stagnation temperature `T0 = T∞(1+0.2M²)` and shock-layer intensity ∝ `log10(1+q_s/1e4)`) — hot apex white-yellow → orange → magenta-violet flanks; animated flow noise (2-octave value noise scrolling from apex to flanks, time uniform), Fresnel edge boost, opacity scales with `min(1, q_s/(2 MW/m²))` and fades to invisible below ~0.02 MW/m² or M < 1.2. A second slightly larger, softer shell adds volume glow.
- **Plasma wake / flow streaks**: ~600 `THREE.Points` (soft circular sprite shader, additive) spawned in the shock layer region near the shoulder, streaming backward (+flow direction), recycled; speed ∝ V/10 km/s, brightness ∝ density intensity and q; hidden when intensity ~0. Also 3–4 thin translucent "streamline" ribbons? Optional; points are enough.
- **Backdrop**: deep space gradient (#04060a → #0a0f1a), sparse starfield points (fade in below 90 km? actually in space more visible; keep constant subtle), warm glow radial behind the shock (billboard sprite, opacity ∝ q_s).
- **Camera**: custom orbit rig — azimuth/elevation around target, distance in Rn units (default 3.4 Rn, limits 1.8–8); drag rotates, wheel zooms, double-click resets. Default view: 3/4 front-side showing shield + shock. Preset buttons on panel header: `CHASE` (3/4 front), `FRONT` (looking at shield), `SIDE` (profile with shock standoff), `RESET`. Slow auto-rotate disabled by default.
- **HUD overlay (HTML over canvas)**: top-left `PanelHeader` "CLOSE-UP · THERMAL RESPONSE", subtitle e.g. "HYPERSONIC · RAREFIED". Bottom-left chip grid (mono, compact): `q_s 1.84 MW/m²`, `T_s 2840 K`, `SHOCK Δ 0.67 m`, `MACH 18.4`, `α 8° · BANK 60°`. Bottom-right: thermal ramp legend with tick labels (300 K → 3000 K) + note `recession ×8 · altitude/scale not to scale`. Top-right small badges: `TURBULENT` when `f_turb > 1.05`, `ABLATING` when clamp active.
- `EarthViewport.tsx` + `EarthRenderer.ts`)**

- **Earth**: sphere `R = 6371 km` (scene unit = 1 km or 1 R_E; use `1 unit = 1000 km` → R=6.371, altitudes scaled accordingly). Day texture: prefer bundled public-domain NASA Blue Marble 2K (`assets/earth_day.jpg`, ~1–2 MB; download during Phase 5, record source/license in README); fallback `globeTexture.ts` procedural equirectangular canvas (fbm-noise continents + ocean).
- **Earth shader**: lit from a fixed sun direction (world-space), soft terminator (smoothstep on `dot(N, L)`), slightly boosted night-side ambient (dark blue), ocean specular optional, subtle atmospheric scattering at limb.
- **Atmosphere**: shell at `R + 100 km` (visual, additive backside Fresnel blue glow); a thin dashed ring/shell at the 120 km entry interface, visible in exaggerated mode and toggled by a chip.
- **Scale modes**: `EXAG ×12` (default) scales altitude offsets above the surface by 12 (`h_vis = h·12`), so 120 km sits 1440 km above a 6371 km Earth (~0.23 R_E). `TRUE` uses `h_vis = h`. HUD chip always shows the active mode; the capsule marker has a minimum screen radius (enlarged) plus label offset, with a "marker not to scale" note.
- **Trajectory**: from result `downrange` → `(lat, lon)` great circle → ECEF unit vectors → positions at `R + h_vis`. Sampled ≤ 400 points. Travelled segment: bright cyan→orange gradient (per-vertex color by heat flux); remaining: dim dashed. Use `Line2`/`LineMaterial` (three examples) for thick screen-space lines, or tube fallback. Current capsule marker: bright hot dot + pulsing ring + short velocity tick; HTML label chip (projected) `ALT 68.2 km · 7.42 km/s`.
- **Ground track**: faint line on surface (`R + 25 km·exag`) below the arc for spatial context (optional; include if cheap).
- **Camera/controls**: OrbitControls (three examples, damping), default view auto-fits trajectory: target = midpoint of visible arc on globe, camera placed outward from arc midpoint normal at ~2.6 R_E with a side offset so the limb and arc are visible. `FOLLOW` toggle (panel header): camera target tracks the capsule position (globe rotates under it; user can still orbit around capsule). `RESET VIEW` refits. Drag rotates, wheel zooms.
- **HUD overlay**: top-left header "EARTH VIEW · POSITION & TRAJECTORY" with subtitle "ALT 68.2 km · DOWNRANGE 1240 km"; top-right chips `[EXAG ×12 | TRUE]` and `[FOLLOW]`; bottom-left legend for travelled/remaining arc + entry interface; bottom-right small north indicator optional.

### 5.6 Right — Thermal & telemetry panel (`TelemetryPanel.tsx`)

Scrollable stack (re-renders at ~20 Hz):
1. **Primary tiles** (2 columns × 3 rows, big mono values): Altitude (km) · Velocity (km/s) · Mach · Dynamic pressure (kPa) · Stagnation heat flux (MW/m²) · Integrated heat load (MJ/m²). Each tile has label, value+unit, and a thin proportional mini-bar where meaningful (flux bar on log scale 0.01–10 MW/m²).
2. **Secondary grid** (2 columns, compact): Surface temp (K) · Back-face temp (K) · Recession (mm) · Remaining ablator (mm, % ) · Mass loss (kg) · Load factor (g). Warning color when approaching limits.
3. **Charts card "Heat flux history"** (SVG, height ~120): total/conv/rad vs time (MW/m²), vertical cursor at current time, dots at peaks; legend.
4. **TPS cross-section card** (`TPSProfile`, ~170 px): layered bar drawn horizontally through thickness: structure (gray steel), insulation (pale), ablator (virgin tan/olive), char (near-black) + thin glowing surface line; removed depth shown as a hatched gap; temperature curve overlaid/underneath along the node positions with a 0–3500 K scale; annotations `T_surface`, `char 2.1 mm`, `recession 3.4 mm`, `back-face 388 K`, back-face limit line at 500 K. For visual balance draw thickness with min 4 px per layer, remaining ablator proportionally; ablation front position = current surface.
5. **Charts card "Entry profile"** (SVG, ~110 px): altitude (km) vs velocity (km/s) with the flown trajectory dimmed up to the cursor (classic corridor plot) — or altitude + velocity vs time if corridor looks empty. Choose corridor; show current marker.
6. **Limits & events card**: three limit rows with progress bars + status badges (`BACK-FACE 388 / 500 K` OK, `ABLATOR 27.1 / 30.0 mm` OK, `MAX LOAD 6.4 g`). Then event log (all events ordered by time, click to jump): colored dot, label, `T+mm:ss`. Limit status thresholds: back-face `OK < 450 ≤ WARN < 500 ≤ BREACH`; margin `OK > 25 % ≥ WARN > 0 ≥ BREACH`; load factor is informational with peak shown.

### 5.7 Timeline (bottom, `Timeline.tsx`)

- Left cluster: restart button, play/pause (Space), speed select (`0.25× 0.5× 1× 2× 4×`; tooltip "1× = full flight in 60 s").
- Center: scrubber track (~full remaining width). Backdrop: faint filled heat-pulse area (q_total,s normalized, log-ish scale) so the user sees where peak heating is. Event markers above the track (colored stems + dots; labels on hover, and persistent labels for entry, peak heating, drogue on wide windows). Knob at current time with glow. Pointer down/drag seeks (pauses playback while dragging, resumes if it was playing on release? — simpler: dragging pauses; user presses play or Space). Clicking a marker seeks to that event and pauses.
- Right: `T+ 03:42.5 / 08:10.0` (mono), plus simulation playback indicator when playing.
- Keyboard shortcuts (global, ignored when an input is focused): Space play/pause, ←/→ seek ± max(0.5 s, 1% duration), Shift+←/→ ±5%, Home/End start/end, M maximize focused panel? (only if easy), 1/2/3 camera presets in close-up? Skip advanced shortcuts. Esc closes drawer.

### 5.8 Mission setup drawer (`MissionDrawer.tsx`)

- Opens from top bar button or `Mission setup` (Esc / backdrop click / X closes). 400 px wide overlay sliding from right over the right column; dim backdrop but keep 3D visible.
- Sections (each collapsible, default all open; drawer body scrolls). Use the existing scenario validation bounds so supported JSON scenarios can be edited without narrowing their values.
  - **Mission**: Entry altitude, entry velocity, flight-path angle, bank angle, angle of attack, latitude, longitude, and heading. A loaded or preset bank schedule is kept unless explicitly replaced with constant bank.
  - **Vehicle**: Mass, nose radius, base radius (max 0.95× nose radius), lift-to-drag ratio, and hypersonic drag coefficient.
  - **Heat shield**: Material select with property summary and ablator thickness.
  - Sticky footer: `[Reset to preset]  [Apply & re-run]`. Reset restores the local draft from its base preset; the active run changes only on Apply. Applying validates the draft, closes the drawer, and starts a new run at entry with autoplay. Editing a built-in setup and applying it creates a Custom scenario. Closing without applying discards the draft.
- Derived readouts shown in drawer: cap half-angle `θ_c`, reference area, shield area, TPS areal mass.

### 5.9 Top bar, export, save/load

- Preset select (custom styling) applies preset immediately (recompute + autoplay).
- `Export CSV` → save dialog default `reentry-<preset>-telemetry.csv`; columns: `t_s, altitude_km, velocity_m_s, mach, gamma_deg, dynamic_pressure_pa, q_conv_W_m2, q_rad_W_m2, q_total_W_m2, heat_load_MJ_m2, surface_temp_K, backface_temp_K, recession_mm, remaining_ablator_mm, mass_loss_kg, load_factor_g, shock_standoff_m`; 3 `#` comment header lines (scenario name, units note, model disclaimer). Rows every 0.2 s (up to ~4500 rows).
- `Save scenario` → JSON `{ "format": "reentry.scenario/1", "scenario": {...} }`; `Load scenario` → parse, validate/clamp, apply. Use preload `saveTextFile`/`openTextFile`.
- `About` popover: version, Electron/Chromium/Three versions, model disclaimer, references list, keyboard shortcuts.

---

## 6. Performance budget & render loop

- `PlaybackEngine` (`src/state/playback.ts`): singleton with `time`, `playing`, `speed`, `duration`; one `requestAnimationFrame` loop advances `time += dtReal * (duration/60) * speed`, clamps at end (auto-pause at end). Subscribers: viewports get every frame (`engine.subscribe(fn)`), React panels get throttled updates (`usePlaybackTime(hz=20)` via zustand or `useSyncExternalStore` snapshot quantized to 50 ms). Renderers read `engine.time` directly inside their own rAF or are invoked by the engine tick (choose: engine tick → `renderer.update(time)` for each mounted viewport; single rAF total).
- Viewport renderers: `renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))`; `ResizeObserver` on host; pause rendering when `document.hidden`; dispose all geometries/materials/targets on unmount; render only when time/result/camera changed or playing (camera damping may need frames while interacting).
- Particle caps: 600 wake points; shock mesh ≤ 2k tris; Earth sphere 64×96 segments; trajectory ≤ 400 points.
- Worker: target full simulate < 200 ms for 1500 s max; transfer typed arrays; UI shows spinner only if > 120 ms.
- Bundle: renderer JS target < 1.5 MB gzip (Three + React + app). Set `build.chunkSizeWarningLimit` to 1600 to silence the known Three chunk-size warning, or split vendor chunk.

---

## 7. Testing & verification plan

**Unit tests (`npm test` → `vitest run`):**
- `atmosphere.test.ts`: US76 checkpoints, boundary continuity, monotonic density to 150 km, speed of sound/viscosity sanity.
- `heating.test.ts`: Sutton–Graves reference values (e.g., ρ=1e-4, Rn=1, V=7000 → `1.7415e-4*0.01*3.43e11 ≈ 5.97e5 W/m²`), scaling laws; surface field peak normalization (max cell ≈ stagnation at α=0; windward shift with α>0; edge/shoulder shaping), radiative calibration point & negligible below 3 km/s.
- `trajectory.test.ts`: each preset terminates with `ok`, no NaN, events ordered, tuning ranges from §4.8, heat load = trapezoid integral, skip rebound assertion (or documented fallback).
- `tps.test.ts`: implicit step stability at large Δt (e.g., 1 s), surface clamp `T_s ≤ T_abl + 1e-6`, recession non-negative & non-decreasing, `remainingAblator ≥ 0`, back-face ≤ surface, cool-down test (no input → temperatures decay monotonically), energy sanity (constant 1 MW/m² on insulated slab heats at expected rate ±10%), char depth ≤ recession, mass loss > 0 when ablating.
- `simulate.test.ts`: full pipeline for all 3 presets and 3 materials: array lengths = N = floor(t_end/0.2)+1, snapshots consistent, events include entry/peak-heating/drogue, all scalars finite; compute time logged (< 500 ms assertion loose).

**Type & build checks:** `npm run typecheck` (renderer `tsc -p tsconfig.json --noEmit` + electron `tsc -p tsconfig.electron.json --noEmit`), `npm run build` (vite build + electron tsc), `npm run dev` manual.

**E2E smoke (`scripts/smoke.mjs` + `REENTRY_E2E=1` in main):**
- Launch Electron (`dist` build) with env `REENTRY_E2E=1`; main exposes query `?e2e=1`, window visible & focused, `backgroundThrottling:false`. Renderer registers `window.__reentryTest` only when `?e2e=1`: `{ ready, applyPreset(id), seek(t), setPlaying(b), getState(), getPeakScrubTimes() }`.
- Script (standalone Node spawning `electron .` with pipe or a dedicated `electron/smoke-main.ts`): waits for ready, for each preset: apply → wait for result → seek to 0, peak heating time (rounded to 0.2 s), end → `webContents.capturePage()` → save `artifacts/screenshots/<preset>-<phase>.png`; also test maximize, drawer open, export via direct function calls; fail on any console error/warning (excluding known Electron security warning if CSP present) or nonzero exit.
- Visual inspection: read screenshots with the image tool; check shock visible & bright at peak heating, surface heat map on windward side, recession/char visible, Earth arc past/future segments, labels, chart cursors, no layout overflow at 1180×720 and 1440×900.
- Add a strict `Content-Security-Policy` meta (`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:;`) to remove Electron's insecure-CSP warning; confirm workers still load (worker-src 'self').

**Packaging verification:** `npm run dist:win` → NSIS installer + `release/win-unpacked/REENTRY.exe`; launch unpacked exe with `REENTRY_E2E=1` or at least verify it opens and renders (earlier spike proved the mechanism). Run `npm run dist:mac` / `dist:linux` only if on those hosts; config is committed untested on Windows.

---

## 8. Build, scripts & packaging

**npm scripts (target):**
```
dev            node scripts/dev.mjs        (vite server :5173 + tsc electron + electron with VITE_DEV_SERVER_URL)
build          npm run build:renderer && npm run build:electron
build:renderer vite build
build:electron tsc -p tsconfig.electron.json
typecheck      tsc -p tsconfig.json --noEmit && tsc -p tsconfig.electron.json --noEmit
test           vitest run
test:watch     vitest
start          electron .
smoke          node scripts/smoke.mjs      (builds if needed, runs E2E, writes artifacts/screenshots)
icons          node scripts/make-icons.mjs (optional: renders build/icon.svg via Electron → build/icon.png 1024²)
dist           npm run build && electron-builder --win nsis --mac dmg --linux AppImage deb (per-host targets)
dist:win       npm run build && electron-builder --win nsis
dist:mac       npm run build && electron-builder --mac dmg
dist:linux     npm run build && electron-builder --linux AppImage deb
```

**tsconfig:** `tsconfig.json` (renderer + tests: target ES2023, module ESNext, moduleResolution bundler, jsx react-jsx, strict, noEmit, lib ES2023/DOM/DOM.Iterable/WebWorker, types [] + vitest included via tests glob, paths none). `tsconfig.electron.json` (electron/: target ES2023, module CommonJS, moduleResolution node10/bundler? use `node`, outDir `dist-electron`, strict, types ["node"], include electron). `vite.config.ts`: `base:'./'`, `plugins:[react()]`, `build.outDir:'dist'`, `worker.format:'es'`, `server.port:5173`, `strictPort:true`, `chunkSizeWarningLimit:1600`.

**electron-builder.yml:**
```yaml
appId: com.reentry.desktop
productName: REENTRY
directories: { output: release, buildResources: build }
files: ["dist/**/*", "dist-electron/**/*", "package.json"]
asar: true
npmRebuild: false
win:   { target: [{ target: nsis, arch: [x64] }], icon: build/icon.png }
nsis:  { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true, createDesktopShortcut: true, shortcutName: REENTRY }
mac:   { target: [{ target: dmg, arch: [x64, arm64] }], category: public.app-category.education, icon: build/icon.png }
linux: { target: [AppImage, deb], category: Science, icon: build/icon.png, maintainer: "REENTRY" }
```
Icons: generate `build/icon.png` (1024², dark rounded square + glowing shield/shock motif) via `scripts/make-icons.mjs` rendering an SVG in an offscreen Electron window; electron-builder converts for each platform. Unsigned builds: Windows SmartScreen may warn; macOS/Linux need signing config on their hosts. No auto-update in v1.

---

## 9. Delivery phases (checklist — update as work proceeds)

### Phase 0 — Documentation & repo hygiene  ☑
- [x] `docs/PLAN.md` (this file) + evidence in `docs/verification/`
- [x] `.gitignore` (node_modules, dist, dist-electron, release, artifacts, *.log, .DS_Store)
- [x] Initial commit after scaffold (local only; **never push** unless asked)

### Phase 1 — Scaffold & cockpit shell  ☑
- [x] package.json (pinned versions, scripts), tsconfigs, vite config, electron-builder.yml, index.html, scripts/dev.mjs, scripts/smoke.mjs
- [x] electron/main.ts (window, dev/prod load, `app://` protocol, preload, IPC save/open, smoke hook), electron/preload.ts (`reentry` API)
- [x] App shell: TopBar, three panel placeholders (CloseupViewport, EarthViewport, TelemetryPanel), Timeline placeholder, MissionDrawer skeleton, tokens/base/app CSS, Logo, PanelHeader, icons, maximize toggle + Esc handling
- [x] Electron TS CJS build works; `npm run dev`, `npm run build`, `npm run smoke`, `npm run typecheck` pass; window opens with zero console errors

**Phase 1 notes (deviations from plan text):**
- `tsconfig.electron.json` uses `module: Node16` / `moduleResolution: Node16` (TS 7 removed `node10` resolution); emits CommonJS because package.json has no `"type": "module"`.
- Vite config is `vite.config.mts` (not `.ts`) to avoid Vite's ESM-in-CJS config warning without making the package ESM.
- Production renderer is served from a custom privileged `app://reentry` scheme (not `file://`); strict CSP is injected only in production builds. Verified working with zero console warnings.
- `scripts/smoke.mjs` currently captures `artifacts/smoke/shell.png` + `shell.json` via the main-process `REENTRY_SMOKE_OUT` hook; it will grow into the full E2E driver in Phase 7.

### Phase 2 — Physics core & worker  ☑
- [x] `src/physics/*` per §4 (constants, units, types, atmosphere, aero, heating, trajectory, tps, events, presets, simulate, worker)
- [x] Tune presets to §4.8 targets; calibrate radiative constant in code
- [x] Worker client (`src/physics/client.ts` or in store): request id, stale-result guard, error propagation
- [x] `tests/*` all green; a debug script/console prints key values for the 3 presets

**Phase 2 notes:**
- Additional modules: `sample.ts` (playback interpolation), `protocol.ts` (typed worker messages and transferable buffers), `client.ts` (latest-wins worker client), `export.ts` (pure CSV/JSON helpers; UI save/load wiring remains Phase 3).
- `preset: 'custom'` is supported for edited scenarios. All scalar angles are radians internally; scenario entry angles are explicitly suffixed `Deg`. Surface/TPS snapshots include `t=0`, each full second and the final simulated scalar time.
- Atmosphere layer pressures are integrated progressively for boundary continuity. Above 86 km, the 7 km scale-height density tail is continuous at the boundary. Radiative heating is forced to zero below 3 km/s in addition to the 1% cutoff.
- Tuned nominal results (`node scripts/physics-report.mjs`, warm process): Apollo 653 s / 2.62 MW/m² / 7.44 g / 21.47 kPa / 6.55 mm recession; LEO 746 s / 0.78 MW/m² / 3.06 g / 0.92 mm; skip first dip 60.8 km, apex 85.5 km (+24.7 km), then terminal altitude ~10.2 km. No nominal breaches. Typical simulation wall time ~140–160 ms on this host after JIT warmup; the first cold invocation may be slower.
- The integration terminates on the first of altitude ≤10 km, speed <180 m/s, or max time; Apollo reaches the speed condition around 11.3 km (rather than exactly 10 km). Skip reaches ~10.2 km. These are expected outcomes under §4.3's existing termination rule; the "drogue" event denotes termination, not necessarily altitude crossing.
- Local surface equilibrium temperature/recession are an approximate per-cell visualization model; the 1-D stagnation TPS model drives the authoritative scalar back-face/recession values. Effective ablation temperatures in §4.6 are calibrated for nonzero nominal recession; this remains educational, not flight-qualified.

### Phase 3 — Data integration, telemetry, charts, timeline, export  ☑
- [x] zustand store (scenario, result, loading/error, drawer, maximizedPanel, view options) + PlaybackEngine + `usePlaybackTime`
- [x] Simulation bootstrap: default preset `apollo-lunar`, run in worker, autoplay
- [x] TopBar (preset select, transport, export/save/load/about) + existing preload IPC handlers in main
- [x] Telemetry tiles, charts (SVG), TPSProfile, limits/alerts, event log, Timeline with heat backdrop + markers + scrub + keyboard
- [x] CSV export + scenario JSON save/load round-trip verified (pure helpers and injected file bridge; native dialog interaction remains manual)

**Phase 3 implementation notes:**
- `src/state/playback.ts` owns the single mission-relative clock. `subscribeFrame` supports future imperative renderers; cached immutable React snapshots publish at 20 Hz plus immediate control/seek notifications. Hidden windows suspend the clock without accumulating hidden time.
- `src/state/store.ts` consumes the existing Phase 2 client and export helpers. A store request epoch guards result, loading, and error together; recompute clears the previous result to prevent mismatched scenario labels/exports. File cancellation is benign; desktop API/read/write failures are visible.
- The existing preload/main-process file bridge is reused. Pure CSV/JSON and injected bridge tests cover units, exact column order, scheduled/custom scenarios, cancellation, and errors. Native dialog interaction still needs manual verification.
- SVG telemetry/chart/TPS components and the timeline share the playback clock. Chart geometry is memoized per result, with extrema-preserving ≤300-point lines. Scrubbing/events pause playback. About, minimal loading/error feedback, and Escape behavior are functional now; full drawer editing/polish remains Phase 6.
- The opt-in `?e2e=1` hook supports a focused Phase 3 smoke: real production worker, three presets, entry/peak/end seeks, populated telemetry, synchronized timeline, and event-marker seek. The full visual/package E2E matrix remains Phase 7.
- Independent Big Pickle QA found no high/medium-severity regressions. Its low-severity findings prompted clearer result/error copy, removal of redundant TopBar error state, a held-Space guard (arrow-key repeat intentionally remains useful), aligned scrubber markers, and exact event samples in the entry-corridor polyline. Regression coverage includes StrictMode remounts, file failures, TPS sampling, and rendered corridor point budgets.

### Phase 4 — Left close-up 3D viewport  ✓
- [x] Capsule geometry, heat-shield and bow-shock shaders, wake particles, backdrop, camera rig, resize/dispose
- [x] HUD overlay, thermal legend, and Chase/Front/Side/Reset camera controls
- [x] Visual verification via screenshots at entry, peak heating, and late cooldown

**Phase 4 notes:**
- Shield vertices align directly with the simulation's 20×36 cell centers, with an averaged pole and a shoulder ring. The heat map uses local surface estimates; the HUD reports stagnation TPS values. The solver's existing ablation flags now travel with the worker result so the badge clears when active ablation stops.
- The close-up uses the same playback frame subscription for play and scrub. The canvas redraws on paused camera moves and resizes, and skips drawing while hidden. Recession displacement is ×8, capped at 35% of the starting ablator thickness; the telemetry panel shows actual simulated recession.
- Production Electron smoke checks the close-up HUD against telemetry for all three presets and exercises hide/restore, resize, and camera controls. Apollo screenshots are generated at `artifacts/smoke/closeup-{entry,peak,peak-side,late}.png`.

### Phase 5 — Middle Earth viewport  ✓
- [x] Bundled 2K NASA Blue Marble day map (credited in README), procedural fallback, Earth shader, atmosphere glow, and switchable 120 km entry-interface ring
- [x] Travelled/remaining trajectory, surface ground track, and a depth-tested capsule marker with a projected altitude/speed label
- [x] EXAG ×12 / TRUE, trajectory fit, Follow, Reset View, and damped orbit with mouse and keyboard controls
- [x] Visual verification screenshots

**Phase 5 notes:**
- The path uses the scenario's entry latitude, longitude, and heading with the solver's downrange distance. Up to 400 vertices retain endpoints and named events. The line split and capsule marker share the same interpolated position; Earth occludes both the marker and its label.
- Verification covers all three presets at entry, peak heating, and end, plus the skip-entry apex in both altitude scales. The smoke also checks the actual rendered marker radius, follow on paused seeks and scale changes, the guide, far-side label occlusion, and maximize/restore. Apollo and skip-entry captures are in `artifacts/smoke/earth-*.png`.

### Phase 6 — Mission drawer, maximize, polish  ✓
- [x] MissionDrawer sections + validation + Apply/Reset + derived readouts; custom scenario flow; recompute+autoplay
- [x] Panel maximize/restore; responsive behavior at 1180×720; loading overlay; error banner
- [x] A11y basics (labels, focusable buttons, Esc closes drawer, visible focus ring), consistent typography
- [x] About dialog + model disclaimer visible in-app

**Phase 6 notes:**
- The drawer shares editable bounds with the scenario sanitizer, keeps display units separate from solver units, and clamps base radius when the nose radius shrinks. Fields outside the drawer are preserved when editing an applied scenario.
- A native modal dialog keeps keyboard navigation out of the cockpit while the drawer is open. Closing restores focus; if Apply disables the preset selector, focus returns to Mission setup instead.

### Phase 7 — E2E smoke, icons, packaging, README  ☑
- [x] `scripts/smoke.mjs` + `?e2e=1` test hooks + screenshots in `artifacts/screenshots/`; console clean
- [x] Reproducible icon generation; Windows NSIS installer built; unpacked exe smoke passed and screenshots inspected
- [x] README: overview/screenshots, features, model equations/limitations, references, controls/scripts, packaging/signing notes, measured verification results
- [x] Typecheck, 69 application tests, 2 smoke-CLI tests, production build, source smoke, Windows packaging, and packaged smoke passed; progress log updated

**Phase 7 implementation notes:**
- Source and packaged smoke use separate `artifacts/screenshots/{source,packaged}/` directories with a fresh run ID in `summary.json`. The CLI rejects stale results, wrong source/packaged mode, incomplete captures, renderer warnings/errors, and missing file/mission checks; it never recursively deletes an artifact directory.
- Existing Phase 3–6 interaction checks are retained. Added full-cockpit captures for all three presets at entry/peak/late, exact 1440×900 and 1180×720 content viewport checks, and a measured 90-frame playback sample (recorded, not a hardware-independent performance assertion).
- File tests exercise the real renderer → preload → IPC → disk path. Picker selections are scripted only when both `REENTRY_E2E=1` and `REENTRY_SMOKE_OUT` are set; no new filesystem IPC is exposed. Round-trip retains bank schedules; CSV shape/finiteness, canceled operations, malformed JSON, and write failure are checked. Native picker UI and installer install/uninstall remain manual checks.
- Big Pickle QA identified a validator/evidence parity gap. The gate now requires all 24 named captures, all five file checks, exact wide/compact viewport evidence, and a finite positive 90-frame measurement (without imposing a cross-hardware FPS threshold). Regression tests reject every missing capture and missing/invalid evidence; both completed source/packaged reports passed the stricter gate.
- Measured results, artifact identification, remaining manual/platform checks, and QA caveats are recorded in `docs/verification/phase7.md`. Phase 7 completion does not claim native-picker UI, installed-shortcut launch/uninstall, macOS/Linux verification, or code signing.

**Definition of done (v1):** app installs/launches on Windows, runs all 3 presets, three synchronized screens render smoothly (no console errors, ~60 fps on the dev machine), every telemetry/chart/timeline element updates and scrubs, TPS degradation is visible and quantified, drawer edits recompute the twin, CSV/JSON export works, tests + typecheck + build + installer pass, README + this plan are accurate.

---

## 10. Risks & mitigations

| Risk | Mitigation |
|---|---|
| Radiative-heating correlation uncertainty | Calibrated power law with explicit calibration point + unit test; radiative toggle-free but visibly labeled approximate; documented in README |
| Skip-entry preset may not rebound with planar 3-DOF tuning | Test asserts rebound; fallback: rename to "Lifting entry (bank reversal)" and assert bank-phase behavior only; record decision in Progress Log |
| Two heavy WebGL scenes on low-end iGPU | Verified 58 fps with DPR ≤ 1.5; particle/mesh caps; pause when hidden; terse shaders; no postprocessing |
| Worker payload / recompute latency | Columnar transferable arrays; 0.2 s output, 1 s snapshots; target < 200 ms |
| Ablation recession is tiny (mm on a ~4.7 m shield) | Close-up displacement exaggerates ×8 with explicit HUD note; TPS cross-section and tiles show true values |
| Recession visual vs physics mismatch | Recession/char computed per-cell from local flux; stagnation 1-D solver drives tiles/profile; both documented |
| Incorrect or unstable TPS numerics (stiff ablation/radiation) | Implicit tridiagonal, linearized radiation with 2 fixed-point iterations, pinned-node clamp; dedicated stability tests |
| TS 7.1 native compiler quirks | Verified `tsc --noEmit` runs in spike; fallback to TS 6.x/5.9.x if unexpected issues |
| Image/texture licensing or fetch failure | Procedural globe fallback; bundled texture must be public domain (NASA) with credit in README |
| mac/Linux build issues undetectable on Windows | Keep all config platform-agnostic, no native modules, no absolute paths, test on Windows only and clearly note in README |
| SmartScreen / unsigned installer warnings | Expected; documented in README (needs certs) |
| rAF throttling in hidden/occluded windows breaking smoke tests | Smoke harness forces visible+focused window with `backgroundThrottling:false`; use explicit seek/time setting rather than waiting for playback |
| CSP blocking module worker | Include `worker-src 'self' blob:`; verify dev, build, and packaged runs after adding CSP |

---

## 11. References (for README / code comments)

- U.S. Standard Atmosphere, 1976 (NOAA-S/T 76-1562), NASA-TM-X-74335.
- Sutton, K., Graves, R. A. (1971). *A General Stagnation-Point Convective-Heating Equation for Arbitrary Gas Mixtures.* NASA TR R-376.
- Tauber, M. E., Sutton, K. (1991). *Stagnation-Point Radiative Heating Relations for Earth and Mars Entries.* J. Spacecraft and Rockets 28(1). (Model here is an approximate calibrated form — see §4.4.)
- Billig, F. S. (1967). *Shock-Wave Shapes around Spherical- and Cylindrical-Nosed Bodies.* J. Spacecraft and Rockets 4(6). (Standoff `0.143·exp(3.24/M²)` for a sphere.)
- Modified Newtonian pressure distribution; blunt-body entry capsule aerothermodynamics (Apollo/Orion CM class geometry, Avcoat/PICA charring ablators).
- Regan, F. J., Anandakrishnan, S. M. *Dynamics of Atmospheric Re-Entry.* (Planar 3-DOF equations.)

---

## 12. Progress log (append entries; newest last)

- **2026-12-27 — Planning complete.** Requirements Q&A finalized (cross-platform, reduced-order Earth capsule, dark cockpit, three-screen layout, slide-over setup drawer, 3D globe + trajectory middle view).
- **2026-12-27 — Verification spikes passed** (see §2): Electron 45.8.2 + Vite 8.4.6 + React 19.3.1 + Three 0.188.0 + TS 7.1.2 + Vitest 5.1.2 + electron-builder 26.18.0; real-GPU WebGL2; two simultaneous viewports 58 fps; module worker in dev and packaged asar; NSIS installer produced. Evidence in `docs/verification/`.
- **2026-12-27 — Phase 0/1 complete.** Scaffold + cockpit shell implemented and verified: `npm run typecheck` ✓, `npm run build` ✓ (renderer 238 kB JS / 17 kB CSS), `npm run smoke` ✓ (3 panels measured 512/445/467 px wide at 1426×827, no console errors/warnings, preload bridge present, production CSP + `app://` protocol working), `npm run dev` ✓ (Vite 200, Electron window opens, no warnings). Screenshot: `artifacts/smoke/shell.png`. Shell is still static placeholders (no physics, store, or Three.js yet).
- **2026-12-29 — Phase 2 complete.** Physics core, worker protocol/client, sampling/export helpers, tuned presets, debug report and 25 Vitest cases implemented. `npm test` ✓ (6 files), `npm run typecheck` ✓, `npm run build` ✓. Three nominal presets satisfy §4.8 broad ranges with a real skip rebound; calibrated effective TPS ablation temperatures and documented terminal-speed behavior above. Next: Phase 3 — worker-backed store, playback, telemetry and charts, timeline, and export UI.
- **2026-12-29 — Phase 3 complete.** Worker-backed Zustand state, mission-relative playback, live telemetry/SVG charts/TPS/limits/events, shared transport/timeline and keyboard controls, CSV/JSON file actions, and About implemented. Independent **Big Pickle** QA found no high/medium regressions; low-severity cleanup and additional regression tests applied. Final checks: `npm run typecheck` ✓; `npm test` ✓ (**11 files / 66 tests**); `npm run build` ✓ (272 kB renderer JS / 85 kB gzip, 22 kB worker); `npm run smoke` ✓ (all three presets at entry/peak/end; real worker under production `app://` + CSP; event seeks, keyboard/repeated Space, scrubbing pause, About, drawer/Escape and maximize/restore; zero console errors/warnings). Wide/compact screenshots inspected, no horizontal overflow; TPS/corridor screenshot at `artifacts/smoke/tps-limits.png`. Native OS file-dialog interaction, dev-mode worker, and packaged installer not reverified in Phase 3; injected bridge tests cover file actions and round-trips. Local pre-pull commit `c9a6070` preserved on `backup/local-main-before-phase3`; current base is GitHub Phase 2 `20cf07b`. Next: Phase 4 close-up 3D viewport.
- **2026-12-29 — Phase 4 complete.** The synchronized Three.js close-up renders the capsule, surface heating and flux contours, recession and char, detached shock, and wake, with orbit controls and a thermal HUD. Typecheck, 66 tests, production build, and Electron smoke passed with zero renderer console errors/warnings. Apollo screenshots inspected for the faint entry shock, bright detached shock and flux contours at peak, and dark char with no visible shock at cooldown. Next: Phase 5 Earth viewport.
- **2026-12-29 — Phase 5 complete.** The Earth viewport renders the day-lit globe, great-circle route, and live capsule marker with two altitude scales and a follow camera. Typecheck, 69 tests, production build, and Electron smoke passed with zero renderer console errors/warnings. Apollo and skip-entry screenshots reviewed in production Electron. Next: Phase 6 mission drawer and polish.
- **2026-12-29 — Phase 6 complete.** Mission setup now supports editable draft values, bank schedule preservation and override, derived readouts, and Apply with recompute/autoplay. Typecheck, 69 tests, production build, and Big Pickle's Electron smoke passed with no console errors/warnings. Smoke also covers invalid input, discard/reset, focus restoration, and existing panel controls. Compact drawer capture: `artifacts/smoke/compact-drawer.png`. Next: Phase 7 packaging and documentation.
- **2026-12-30 — Phase 7 complete.** Pulled completed Phases 4–6 by clean fast-forward to `fb92841`, then added source/packaged E2E reporting, 24 screenshots per run, real preload/IPC/disk file checks with scripted picker selections, deterministic SVG→1024px icon generation, README/model/reference/platform documentation, and curated screenshots. Checks: typecheck ✓; 12 Vitest files / 69 tests ✓; 2 smoke-CLI tests ✓; build ✓; source smoke ✓; `dist:win` ✓; unpacked Windows smoke ✓. Both smoke reports show zero renderer warnings/errors and ~60 fps over 90 frames. Installer: `release/REENTRY-0.1.0-Setup.exe` (124,280,790 bytes, unsigned). Independent **Big Pickle** QA prompted stricter validation of every emitted capture/file/layout/performance check; targeted regression tests and both existing runtime reports passed the hardened gate. Detailed evidence and explicit manual/platform limits: `docs/verification/phase7.md`. Native OS dialogs and installer install/uninstall were not automated; macOS/Linux remain unverified. No release published or remote changes pushed as part of Phase 7.
