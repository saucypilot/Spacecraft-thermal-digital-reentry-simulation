# REENTRY

REENTRY is a desktop visualization of atmospheric reentry and spacecraft heat-shield response.

An Electron + React + TypeScript app with two Three.js views and a deterministic, reduced-order physics worker. Explore a blunt-body capsule's entry, heating pulse, and estimated thermal protection system (TPS) degradation on one synchronized, scrubbable timeline.

**For visualization, education, and exploratory trade studies only. Not certified CFD, flight-qualified thermal analysis, or a tool for flight-safety decisions.**

![REENTRY cockpit: capsule heating, Earth trajectory, and telemetry](docs/screenshots/overview.png)

## Features

- **Close-up:** capsule heat map and flux contours, illustrative detached bow shock and plasma wake, char and exaggerated recession, camera presets, and live thermal HUD.
- **Earth view:** NASA day map, travelled/remaining trajectory, ground track, capsule marker, follow/orbit camera, and true or exaggerated altitude.
- **Thermal & telemetry:** heating histories, entry corridor, layered TPS temperature profile, recession and mass loss, limits, and clickable events.
- Three mission presets, editable mission/vehicle/TPS parameters, panel maximize/restore, CSV telemetry export, and versioned scenario JSON save/load.
- Local simulation and bundled imagery; no online service is required at runtime.

## Install and develop

Use **Node.js 26 with npm 11**, matching the documented development host, plus Git. This is a recommendation, not a tested support range. The 3D views require **WebGL 2**; the desktop layout has a minimum window size of 1180 × 720.

From a checkout:

```sh
npm ci
npm run dev
```

The development script starts Vite and Electron together. For a production-source launch:

```sh
npm run build
npm start
```

### Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Develop with Vite and Electron |
| `npm run build` | Build renderer/worker to `dist/` and Electron to `dist-electron/` |
| `npm run build:renderer` / `npm run build:electron` | Build one side |
| `npm start` | Launch the existing build with Electron |
| `npm run typecheck` | Check renderer/tests and Electron TypeScript |
| `npm test` / `npm run test:watch` | Run Vitest once / in watch mode |
| `npm run test:smoke` | Test smoke CLI options and rejection of stale/incomplete evidence |
| `npm run icons` | Generate the packaging icon |
| `npm run smoke` | Exercise the built source app in Electron |
| `npm run smoke -- --exe release/win-unpacked/REENTRY.exe` | Exercise the unpacked Windows app |
| `npm run dist` | Build and package using the current host's configured targets |
| `npm run dist:win` / `npm run dist:mac` / `npm run dist:linux` | Build and package the named platform |

Build before source smoke (or use `npm run smoke -- --build`); build/package before packaged smoke. Smoke evidence is written under `artifacts/screenshots/{source,packaged}/`: `summary.json`, `<preset>-{entry,peak-heating,late}.png`, `layout-wide.png`, and `layout-compact.png`. Preset names are the IDs below. Generated build, release, and smoke artifacts are not the curated README images.

The smoke uses the real renderer, physics worker, preload bridge, IPC, and disk I/O. It scripts file-picker selections to verify CSV/JSON round-trips, cancellation, invalid JSON, and write failures without interactive prompts. **Native file-picker UI and installer install/uninstall still require manual checks.** Smoke mode is opt-in; normal launches use native dialogs. Source and packaged evidence have separate run IDs so stale artifacts cannot pass.

**Verification status:** See [docs/PLAN.md progress log](docs/PLAN.md#12-progress-log-append-entries-newest-last) for measured results. Commands here describe the workflow, not a claim that a particular build or platform has passed.

The [2026-12-30 verification report](docs/verification/phase7.md) records passing typecheck, 69 application tests, 2 smoke-CLI tests, production build, source smoke, Windows NSIS build, and unpacked Windows smoke. Both smoke runs produced 24 captures, passed file round-trips, reported no renderer console warnings/errors, and sampled approximately 60 fps on the verification machine.

## Missions

Selecting a preset immediately recomputes the run and autoplays from entry. Apollo lunar return is the default. These are tuned illustrative scenarios, not reconstructions of flown missions.

| Preset (ID) | Entry altitude | Entry speed | Flight-path angle | Bank | Initial Avcoat-like shield |
|---|---:|---:|---:|---|---:|
| Apollo lunar return (`apollo-lunar`) | 120 km | 11.0 km/s | −6.2° | 60° | 30 mm |
| LEO station return (`leo-return`) | 120 km | 7.6 km/s | −0.55° | 0° | 25 mm |
| Lifting skip entry (`skip-entry`) | 122 km | 11.0 km/s | −5.55° | 70° → 5° at 23 s → 85° at 42 s | 34 mm |

The skip preset uses timed lift modulation to produce an altitude rebound before final descent.

### Mission setup

![Mission setup drawer with editable entry, vehicle, and heat-shield parameters](docs/screenshots/mission-setup.png)

Open **Mission setup** to edit entry altitude/speed, flight-path angle, bank, angle of attack, entry location/heading, mass, nose/base radii, lift-to-drag ratio, drag coefficients, TPS material, and ablator thickness. Material choices are Avcoat-like, PICA-like, and carbon-phenolic.

- **Apply & re-run** validates the draft, closes the drawer, recomputes, and restarts autoplay at entry. Changed built-in setups become Custom scenarios.
- **Reset to preset** resets only the draft to its base preset; Apply is still required.
- Close, backdrop click, or **Escape** discards unapplied edits.
- A preset/loaded bank schedule is preserved unless **Use constant bank** is selected. The drawer does not edit schedule time points.
- Base radius cannot exceed 95% of nose radius. Derived geometry, material properties, and TPS areal mass are shown in the drawer.

## Controls and files

| Action | Control |
|---|---|
| Play/pause | Transport button or **Space** |
| Playback speed | 0.25×, 0.5×, 1×, 2×, 4×; **1× plays a full mission in 60 real seconds** |
| Seek | Timeline drag, event marker, or event-log entry; seeking pauses playback |
| Keyboard seek | **←/→**: 1% of mission duration (at least 0.5 simulated seconds); **Shift+←/→**: 5% |
| Start/end | **Home / End**; restart button returns to entry |
| Maximize/restore | Button in each panel header; **Escape** restores a maximized panel when no overlay is open |
| Orbit/zoom either 3D view | Drag / mouse wheel; focus the view for **arrow keys / + and −** |
| Close-up camera | **Chase / Front / Side / Reset**; double-click also resets |
| Earth camera | **Follow** tracks the capsule; **Reset view** disables follow and fits the trajectory |
| Earth scale | **EXAG ×12** scales altitude only; **True** shows actual altitude; marker remains enlarged |
| Entry guide | Toggle **120 km interface** in exaggerated Earth mode |

Camera arrows take precedence while a 3D view is focused. Global playback shortcuts are suppressed while editing inputs or using modal overlays; focused buttons retain their normal keyboard behavior.

**Export CSV** saves sampled scalar telemetry with units in the column names and a model disclaimer in comment headers. **Save / Load** uses JSON with format `reentry.scenario/1`; loaded numeric values are sanitized/clamped to supported input bounds. File actions use native desktop dialogs. **About** shows runtime versions, controls, and the model disclaimer.

## Model, equations, and limits

Implementation and empirical constants live in [`src/physics/`](src/physics/); the detailed specification and calibration notes are in [docs/PLAN.md §4](docs/PLAN.md#4-physics-model-specification).

**Units:** SI internally: m, s, kg, K, Pa, W/m², and J. Internal angles are radians except scenario fields explicitly suffixed `Deg`. The UI displays km, km/s, kPa, MW/m², MJ/m², mm, K, and g as labeled. CSV units may differ from UI units; read each column name.

### Atmosphere and flight

The atmosphere uses U.S. Standard Atmosphere 1976 layers to 86 km, then a continuous exponential density tail with a 7 km scale height. Atmospheric altitude is clamped to 0–150 km, even though scenario input permits up to 160 km; this is not a high-altitude thermosphere model.

Planar lifting entry over a spherical, non-rotating Earth integrates radius `r`, downrange angle `θ`, speed `V`, and flight-path angle `γ` with fixed-step RK4 (`Δt = 0.1 s`):

```text
dr/dt = V sin γ
dθ/dt = V cos γ / r
dV/dt = −D/m − (μ/r²) sin γ
dγ/dt = L cos σ/(mV) + (V/r − μ/(r²V)) cos γ
D = ½ρV² S CD(M),  L = D (L/D),  S = π baseRadius²
```

Here `μ` is Earth's gravitational parameter and `σ` is bank angle (0° lift up, 180° lift down). Drag coefficient blends between subsonic and hypersonic values. Lateral lift is omitted: latitude/longitude follow a great circle from the entry location and heading, not a bank-steered crossrange solution.

Scalar outputs are sampled every 0.2 s; surface/TPS snapshots every 1 s, with interpolation for playback. Nominal runs stop at the first of altitude ≤10 km, speed <180 m/s, or 1500 s (JSON scenarios can change altitude/time limits). The final **drogue** event labels simulation termination; it is not a parachute deployment model or landing prediction.

### Heating

Base Sutton–Graves stagnation convection:

```text
q_conv,base = 1.7415×10⁻⁴ √(ρ/Rn) V³   [W/m²]
q_conv = f_turb q_conv,base
q_rad = C_rad Rn¹·⁰ ρ¹·²² V⁸·⁵
q_total = q_conv + q_rad
```

`Rn` is nose radius. The Reynolds-based engineering multiplier `f_turb` ranges from 1 to 1.6, using edge density approximated as 1.2 times freestream density. The radiative power law is **an approximate calibrated form**, not a full Tauber–Sutton implementation: at `Rn=4.69 m`, `ρ=2×10⁻⁴ kg/m³`, `V=11000 m/s`, it equals 20% of unaugmented convection. Radiation is zero below 3 km/s or below 1% of base convection.

A 20×36 spherical-cap grid distributes heating using incidence/modified-Newtonian-inspired shaping, an angle-of-attack asymmetry, and an empirical shoulder enhancement. Integrated heat load is `∫q dt`. Bow-shock standoff uses a Billig-style sphere estimate, `δ = 0.143 Rn exp(3.24/M²)` in its applicable visual regime. Shock glow, plasma, and wake are illustrative graphics, not solved gas chemistry or CFD fields.

### TPS and ablation

The stagnation TPS uses 1-D finite volumes with implicit backward-Euler conduction through 24 ablator, 8 insulation, and 5 structure nodes:

```text
ρ cp ∂T/∂t = ∂/∂x (k ∂T/∂x)
surface loss = ε σ_SB T_surface⁴
recession rate = max(0, q_in − ε σ_SB T_ablate⁴ − q_conduction) / (ρ_ablator h_eff)
```

The initial temperature is 300 K; the back face is adiabatic. An effective material temperature clamp drives ablation; recession is capped at initial ablator thickness. Char depth follows recession, with simplified char-property switching on a fixed reference grid, not a moving-boundary pyrolysis solver. Material properties/clamp temperatures are representative, calibrated educational values, **not certified material allowables**.

Stagnation 1-D results drive scalar surface/back-face temperatures, remaining ablator, recession, and the TPS profile. The heat-map cells instead use approximate local radiative equilibrium and integrated excess-flux recession; area-weighted local recession estimates mass loss. Consequently, local colors/recession and stagnation telemetry need not agree exactly. Ablation does not feed back into trajectory mass or aerodynamic geometry.

- Back-face **warning: 450 K; limit: 500 K**.
- Remaining ablator **warning: ≤25%; breach: 0%**. These are fixed educational thresholds, not safety margins for a real vehicle.
- Close-up recession is visually **×8**, capped at 35% of initial ablator thickness; telemetry uses actual simulated values. Earth altitude defaults to **×12**; capsule marker size is not physical.
- No CFD, 6-DOF attitude dynamics, Earth rotation/winds, crossrange guidance, detailed chemistry, flight certification, or non-Earth atmospheres. Input bounds ensure supported numerical inputs, not validated engineering accuracy throughout that range.

## Packaging and platform status

Each `dist:*` command regenerates the icon before building and packaging. Run `npm run icons` separately to regenerate `build/icon.png` from the original `build/icon.svg`. Output packages go to `release/`.

| Platform | Configured output | Status |
|---|---|---|
| Windows x64 | NSIS `REENTRY-<version>-Setup.exe`; unpacked `release/win-unpacked/REENTRY.exe` | **Unsigned**; see progress log for measured build/launch results |
| macOS x64 / arm64 | DMG | Configured, **unverified**; requires verification on macOS |
| Linux | AppImage and deb | Configured, **unverified**; requires verification on Linux |

After `npm run dist:win`, the installer is `release/REENTRY-0.1.0-Setup.exe`. You can instead run `release/win-unpacked/REENTRY.exe` without installation; keep its entire folder intact. Installer install/uninstall has not been automated or verified by the unpacked-app smoke.

Windows NSIS is per-user, allows installation-directory selection, and creates a desktop shortcut. Unsigned Windows binaries may trigger SmartScreen or publisher warnings; no signing certificate is included. macOS signing/notarization is not configured or verified. Code signing and automatic updates are outside v1 scope. Do not treat packaging configuration as evidence of cross-platform compatibility.

## References

- *U.S. Standard Atmosphere, 1976.* NOAA-S/T 76-1562; NASA-TM-X-74335.
- Sutton, K. & Graves, R. A. (1971). *A General Stagnation-Point Convective-Heating Equation for Arbitrary Gas Mixtures.* NASA TR R-376.
- Tauber, M. E. & Sutton, K. (1991). *Stagnation-Point Radiative Heating Relations for Earth and Mars Entries.* Journal of Spacecraft and Rockets, 28(1). The app uses a calibrated approximation.
- Billig, F. S. (1967). *Shock-Wave Shapes around Spherical- and Cylindrical-Nosed Bodies.* Journal of Spacecraft and Rockets, 4(6).
- Regan, F. J. & Anandakrishnan, S. M. *Dynamics of Atmospheric Re-Entry.* Planar entry equations.
- Modified Newtonian pressure distributions and representative Apollo/Orion-class blunt-body geometry and charring ablators inform the simplified surface model.

## Earth imagery

The globe uses [Blue Marble: Next Generation](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/), August 2004. Credit: **NASA Earth Observatory**, produced by Reto Stöckli, NASA Goddard Space Flight Center. The bundled [2K day texture](https://assets.science.nasa.gov/dynamicimage/assets/science/esd/eo/images/bmng/bmng-topography-bathymetry/august/world.topo.bathy.200408.3x5400x2700.jpg?w=2048&h=1024&fit=clip) is used under [NASA’s media usage guidelines](https://www.nasa.gov/nasa-brand-center/images-and-media/).
