import path from 'node:path';

export const REQUIRED_SMOKE_SCREENSHOTS = [
  ...['apollo-lunar', 'leo-return', 'skip-entry'].flatMap(preset =>
    ['entry', 'peak-heating', 'late'].map(phase => `${preset}-${phase}.png`)),
  'shell.png', 'layout-wide.png',
  'closeup-entry.png', 'earth-entry.png', 'closeup-peak.png', 'earth-peak.png',
  'closeup-late.png', 'earth-late.png', 'closeup-peak-side.png',
  'earth-skip-exaggerated.png', 'earth-skip-true.png',
  'compact.png', 'layout-compact.png', 'compact-drawer.png', 'tps-limits.png',
];

export function parseSmokeOptions(args, root) {
  let build = false;
  let executable;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--build') build = true;
    else if (args[i] === '--exe' && args[i + 1] && !args[i + 1].startsWith('--')) {
      if (executable) throw new Error('--exe may only be specified once.');
      executable = path.resolve(root, args[++i]);
    } else {
      throw new Error(`Unknown or incomplete option: ${args[i]}. Use --build or --exe <path>.`);
    }
  }
  if (build && executable) throw new Error('--build cannot be combined with --exe: package the app first.');
  return { build, executable, mode: executable ? 'packaged' : 'source' };
}

export function validateSmokeSummary(result, { runId, mode }) {
  const failures = [];
  if (result.runId !== runId) failures.push('Result belongs to a different smoke run.');
  if (result.status !== 'passed') failures.push(result.error ?? 'Smoke did not report success.');
  if (result.packaged !== (mode === 'packaged')) failures.push('Wrong application mode was launched.');
  const messages = Array.isArray(result.console) ? result.console : [];
  if (!Array.isArray(result.console)) failures.push('Console evidence is missing.');
  for (const entry of messages) {
    if (['error', 'warning', 'warn', 'level-2', 'level-3', '2', '3'].includes(String(entry.level).toLowerCase())) {
      failures.push(`[${entry.level}] ${entry.message}`);
    }
  }
  if (result.info?.panelCount !== 3 || result.info?.horizontalOverflow !== false) failures.push('Panel/layout checks failed.');
  const wide = result.layouts?.wide;
  const compact = result.layouts?.compact;
  if (wide?.width !== 1440 || wide?.height !== 900 || wide?.horizontalOverflow !== false ||
      compact?.w !== 1180 || compact?.h !== 720) {
    failures.push('Exact wide/compact viewport evidence is missing or invalid.');
  }
  if (!(result.performance?.frames >= 90) || !Number.isFinite(result.performance?.fps) ||
      result.performance.fps <= 0 || !(result.performance.dpr > 0)) {
    failures.push('Playback frame measurement is missing or invalid.');
  }
  const missions = result.integration?.missions;
  for (const preset of ['apollo-lunar', 'leo-return', 'skip-entry']) {
    if (!missions?.some(mission => mission.preset === preset && mission.phases?.length === 3)) {
      failures.push(`Missing verified mission: ${preset}.`);
    }
  }
  if (result.integration?.controls !== true) failures.push('Transport/drawer checks were not completed.');
  for (const check of ['roundTrip', 'csv', 'cancellation', 'malformed', 'writeFailure']) {
    if (result.files?.[check] !== true) failures.push(`File check was not completed: ${check}.`);
  }
  const screenshots = Array.isArray(result.screenshots) ? result.screenshots : [];
  for (const name of REQUIRED_SMOKE_SCREENSHOTS) {
    if (!screenshots.includes(name)) failures.push(`Missing capture: ${name}.`);
  }
  return failures;
}
