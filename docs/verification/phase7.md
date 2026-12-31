# Phase 7 verification — 2026-12-30

Base: `fb92841` (completed Phases 4–6). Phase 7 changes are local until explicitly committed/pushed.

## Automated checks

| Check | Observed result |
|---|---|
| `npm run typecheck` | Passed |
| `npm test` | Passed: 12 files, 69 tests |
| `npm run test:smoke` | Passed: 2 Node tests for CLI options and rejection of stale/incomplete evidence |
| `npm run build` | Passed: renderer ~925 kB / 251 kB gzip; worker ~23 kB |
| Icon generation | 1024×1024 PNG decoded and visually inspected; two generations (including alternate CWD) were identical |
| `npm run smoke -- --build` | Passed: source application; 24 captures, no renderer warnings/errors |
| `npm run dist:win` | Passed: unsigned Windows x64 NSIS installer and unpacked application |
| `npm run smoke -- --exe release/win-unpacked/REENTRY.exe` | Passed: packaged application; 24 captures, real file round-trip, zero renderer warnings/errors |

## Source smoke evidence

Local generated report: `artifacts/screenshots/source/summary.json`.

- Real production `app://` renderer, physics worker, two WebGL scenes, preload, IPC, and filesystem.
- Apollo, LEO, and skip presets at entry, peak heating, and terminal time; all three views and timeline agree.
- Entry/peak/cooldown screenshots reviewed. Additional captures include close-up camera presets, skip apex at exaggerated/true altitude, TPS/corridor, and the mission drawer.
- Exact content viewports: 1440×900 and 1180×720, with no horizontal overflow and a settled drawer within the compact viewport.
- Existing interaction assertions cover transport, keyboard/repeated Space, paused scrubbing, About, drawer draft isolation/validation/reset/apply, schedule retention/override, focus restoration, camera controls, follow, occlusion, and panel maximize/restore.
- Scripted picker selections exercise actual CSV/JSON writes and reads, preserve scheduled-scenario fields, verify all 17 CSV columns and finite rows, and test cancellation, invalid JSON, and disk-write errors.
- Short playback sample: 90 frames, **60.0 fps**, DPR 1.25. This is an observation on this machine, not a sustained or cross-hardware performance guarantee.
- A preliminary compact-bound assertion ran before the drawer's entry animation finished. The harness now waits for its animations before testing final geometry; the rerun passed.

Curated README images are copied from this run to `docs/screenshots/overview.png` and `docs/screenshots/mission-setup.png`.

## Windows package

- Electron-builder 26.18.0 with Electron 45.8.2; Windows host reported 10.0.26300.
- Installer: `release/REENTRY-0.1.0-Setup.exe` (**124,280,790 bytes**).
- Unpacked application: `release/win-unpacked/REENTRY.exe`; keep the entire folder when running it without installing.
- Packaged report: `artifacts/screenshots/packaged/summary.json` explicitly confirms `packaged: true`, version `0.1.0`, a distinct run ID, and zero renderer console warnings/errors.
- The packaged app passed the same mission, control, viewport, drawer, CSV/JSON, and screenshot checks as the source run. Representative packaged entry/peak/cooldown screenshots were visually inspected.
- Packaged short playback sample: **60.0 fps**, DPR 1.25. The sample is observational, not a cross-hardware guarantee.
- No signing certificate is configured; electron-builder explicitly skipped signing.

Artifact SHA-256 identifiers recorded after building and smoking this package:

```text
REENTRY-0.1.0-Setup.exe  570C0D78447AA3D888FEAF01D48ADAC3A9748BE2A87CFDCF27BE02CD92AB3C1F
win-unpacked/REENTRY.exe 20651244CB373F4A7C94AF5E64C1505F47ACE3931474D45877A1DFC924C4C136
```

## Independent QA and correction

Big Pickle performed a read-only delivery review. It identified a medium-severity mismatch between the rich runtime evidence and the narrower CLI acceptance gate. The gate now requires all **24 named screenshots**, all five file checks (including malformed JSON and write failure), exact viewport dimensions/overflow evidence, and valid frame-measurement data. Regression tests reject each omitted screenshot and missing/invalid evidence. The two Node tests passed again, and both completed source/packaged runtime reports passed the hardened validator. Application runtime code was unchanged by this correction; no package rebuild was needed.

QA also identified residual validation limits: native picker UI is not exercised; the smoke runner does not enforce executable path/hash/signature identity (the hashes above identify this observed build, not an automated identity gate); renderer crashes fail indirectly via exit/timeout/missing evidence rather than a dedicated crash sentinel. These are not represented as verified checks.

## Remaining manual/platform checks

- Native file-picker interaction: selections are scripted in E2E mode; native picker UI is not automated.
- NSIS installer install/uninstall and installed-app launch: not performed automatically.
- Windows binaries are unsigned; SmartScreen/publisher warnings are expected.
- macOS/Linux packaging, signing, and execution require their own hosts and remain unverified.
- Independent Big Pickle QA completed; its evidence-gate finding was corrected and rechecked by the parent session. Native/platform/identity limitations above remain explicit.
