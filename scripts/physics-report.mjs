// Prints key trajectory, heating, TPS and event metrics for the built-in presets (or custom JSON file).
// Uses Vite's SSR module loader so TypeScript sources run directly without a separate compile step.
// Usage: node scripts/physics-report.mjs [path-to-scenario.json]
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

const vite = await createServer({
  server: { middlewareMode: true, hmr: false },
  appType: 'custom',
  logLevel: 'error',
});

try {
  const { simulate } = await vite.ssrLoadModule('/src/physics/simulate.ts');
  const { createPreset, BUILTIN_PRESET_IDS, parseScenarioFile } = await (async () => {
    const p = await vite.ssrLoadModule('/src/physics/presets.ts');
    const ex = await vite.ssrLoadModule('/src/physics/export.ts');
    return { ...p, parseScenarioFile: ex.parseScenarioFile };
  })();

  const scenarios = [];
  const arg = process.argv[2];
  if (arg) {
    scenarios.push(parseScenarioFile(readFileSync(arg, 'utf8')));
  } else {
    for (const id of BUILTIN_PRESET_IDS) scenarios.push(createPreset(id));
  }

  for (const scenario of scenarios) {
    const r = simulate(scenario);
    const s = r.scalars;
    const MW = 1e6;
    const peakHeatIdx = s.qTotalStag.reduce((best, v, i, a) => (v > a[best] ? i : best), 0);

    // First local minimum below 80 km and subsequent rebound maximum (for skip analysis)
    let dipMinAlt = Infinity;
    let dipTime = 0;
    let reboundMaxAlt = -Infinity;
    let reboundTime = 0;
    let foundDip = false;
    let dippedBelow80 = false;
    for (let i = 1; i < s.t.length - 1; i++) {
      if (!foundDip) {
        if (s.altitude[i] < 80e3) dippedBelow80 = true;
        if (s.altitude[i] <= s.altitude[i - 1] && s.altitude[i] < s.altitude[i + 1]) {
          foundDip = true;
          dipMinAlt = s.altitude[i];
          dipTime = s.t[i];
        }
      } else {
        if (s.altitude[i] > reboundMaxAlt) {
          reboundMaxAlt = s.altitude[i];
          reboundTime = s.t[i];
        }
      }
    }

    console.log(`\n=== ${r.scenario.name} (${r.scenario.preset}) ===`);
    console.log(
      `duration=${r.meta.duration.toFixed(1)} s | samples=${s.t.length} | snaps=${r.surface.t.length} | wall=${r.summary.wallMs.toFixed(1)} ms | status=${r.summary.status}`,
    );
    console.log(
      `peak q_s=${(r.peaks.qTotal / MW).toFixed(3)} MW/m² (at t=${s.t[peakHeatIdx].toFixed(1)} s, conv=${(s.qConvStag[peakHeatIdx] / MW).toFixed(3)}, rad=${(s.qRadStag[peakHeatIdx] / MW).toFixed(3)}, q̄=${(s.dynamicPressure[peakHeatIdx] / 1e3).toFixed(1)} kPa, alt=${(s.altitude[peakHeatIdx] / 1e3).toFixed(1)} km)`,
    );
    console.log(
      `peak G=${r.peaks.g.toFixed(2)} | max q̄=${(r.peaks.qDynamic / 1e3).toFixed(2)} kPa | heat load=${(r.peaks.heatLoad / 1e6).toFixed(1)} MJ/m²`,
    );
    console.log(
      `T_surface max=${Math.max(...s.surfaceTemp).toFixed(0)} K | T_backface max=${r.peaks.backfaceTemp.toFixed(1)} K | recession=${(r.peaks.recession * 1000).toFixed(2)} mm | remaining=${(100 * s.remainingAblator[s.t.length - 1] / r.scenario.tps.ablatorThickness).toFixed(1)}% | mass loss=${r.peaks.massLoss.toFixed(2)} kg`,
    );
    if (scenario.preset === 'skip-entry' || foundDip) {
      console.log(
        `skip profile: dippedBelow80km=${dippedBelow80} | first dip min=${(dipMinAlt / 1e3).toFixed(2)} km at t=${dipTime.toFixed(1)} s | rebound max=${(reboundMaxAlt / 1e3).toFixed(2)} km at t=${reboundTime.toFixed(1)} s | rebound gain=${((reboundMaxAlt - dipMinAlt) / 1e3).toFixed(2)} km`,
      );
    }
    console.log(
      'events:',
      r.events.map((e) => `${e.type}@T+${e.t.toFixed(1)}${e.value !== undefined ? `(${e.value.toFixed(2)} ${e.unit ?? ''})` : ''}`).join(', '),
    );
  }
} finally {
  await vite.close();
}
