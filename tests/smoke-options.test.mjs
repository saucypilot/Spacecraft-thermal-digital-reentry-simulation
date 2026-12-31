import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { parseSmokeOptions, validateSmokeSummary } from '../scripts/smoke-options.mjs';

const root = process.cwd();
test('parses source and packaged smoke without a shell command', () => {
  assert.equal(parseSmokeOptions(['--build'], root).build, true);
  assert.equal(parseSmokeOptions(['--exe', 'release/a file.exe'], root).executable, path.resolve(root, 'release/a file.exe'));
  assert.throws(() => parseSmokeOptions(['--exe'], root));
  assert.throws(() => parseSmokeOptions(['--unknown'], root));
  assert.throws(() => parseSmokeOptions(['--build', '--exe', 'app.exe'], root));
});

function summary() {
  const presets = ['apollo-lunar', 'leo-return', 'skip-entry'];
  return {
    runId: 'current', status: 'passed', packaged: false, console: [],
    info: { panelCount: 3, horizontalOverflow: false },
    layouts: { wide: { width: 1440, height: 900, horizontalOverflow: false }, compact: { w: 1180, h: 720 } },
    performance: { frames: 90, fps: 60, dpr: 1.25 },
    integration: { controls: true, missions: presets.map(preset => ({ preset, phases: [0, 1, 2] })) },
    files: { roundTrip: true, csv: true, cancellation: true, malformed: true, writeFailure: true },
    screenshots: [...presets.flatMap(preset => ['entry', 'peak-heating', 'late'].map(phase => `${preset}-${phase}.png`)),
      'shell.png', 'layout-wide.png', 'compact.png', 'layout-compact.png', 'compact-drawer.png', 'tps-limits.png',
      'closeup-entry.png', 'closeup-peak.png', 'closeup-late.png', 'closeup-peak-side.png',
      'earth-entry.png', 'earth-peak.png', 'earth-late.png', 'earth-skip-exaggerated.png', 'earth-skip-true.png'],
  };
}

test('accepts complete evidence but rejects stale, wrong-mode, incomplete and warning runs', () => {
  const expected = { runId: 'current', mode: 'source' };
  assert.deepEqual(validateSmokeSummary(summary(), expected), []);
  assert.notEqual(validateSmokeSummary(summary(), { ...expected, runId: 'stale' }).length, 0);
  assert.notEqual(validateSmokeSummary(summary(), { ...expected, mode: 'packaged' }).length, 0);
  for (const mutate of [
    result => { result.console = [{ level: 'warning', message: 'WebGL failure' }]; },
    result => { result.screenshots.pop(); },
    result => { result.files.roundTrip = false; },
    result => { result.integration.missions.pop(); },
    result => { result.info.horizontalOverflow = true; },
    result => { result.files.malformed = false; },
    result => { delete result.files.writeFailure; },
    result => { delete result.layouts; },
    result => { result.layouts.wide.width = 1439; },
    result => { result.layouts.compact.h = 719; },
    result => { delete result.performance; },
    result => { result.performance.fps = NaN; },
    result => { result.performance.frames = 0; },
    result => { delete result.console; },
    result => { result.console = [{ level: 2, message: 'Numeric warning' }]; },
  ]) {
    const result = summary();
    mutate(result);
    assert.notEqual(validateSmokeSummary(result, expected).length, 0);
  }
  for (const screenshot of summary().screenshots) {
    const result = summary();
    result.screenshots = result.screenshots.filter(name => name !== screenshot);
    assert.notEqual(validateSmokeSummary(result, expected).length, 0, `Missing ${screenshot} should fail`);
  }
});
