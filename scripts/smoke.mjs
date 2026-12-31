// Source: npm run smoke -- --build
// Packaged Windows: npm run smoke -- --exe release/win-unpacked/REENTRY.exe
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';
import { parseSmokeOptions, validateSmokeSummary } from './smoke-options.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function main() {
  const options = parseSmokeOptions(process.argv.slice(2), root);
  if (options.build) {
    const build = spawnSync(process.platform === 'win32' ? 'cmd.exe' : 'npm',
      process.platform === 'win32' ? ['/d', '/s', '/c', 'npm run build'] : ['run', 'build'], {
      cwd: root, stdio: 'inherit',
    });
    if (build.status !== 0) throw new Error(`Build failed (exit ${build.status}).`);
  }
  if (options.executable) {
    if (!existsSync(options.executable) || !statSync(options.executable).isFile()) throw new Error(`Executable not found: ${options.executable}`);
  } else if (!existsSync(path.join(root, 'dist-electron/main.js')) || !existsSync(path.join(root, 'dist/index.html'))) {
    throw new Error('Build output missing. Run npm run build or npm run smoke -- --build.');
  }
  const runId = randomUUID();
  const outDir = path.join(root, 'artifacts', 'screenshots', options.mode);
  const env = {
    ...process.env,
    REENTRY_E2E: '1',
    REENTRY_SMOKE_OUT: outDir,
    REENTRY_SMOKE_RUN_ID: runId,
    REENTRY_SMOKE_EXPECT_PACKAGED: String(options.mode === 'packaged'),
  };
  delete env.ELECTRON_RUN_AS_NODE;
  // Never erase a user's artifact directory. A nonce prevents stale results from passing.
  const run = spawnSync(options.executable ?? electronPath, options.executable ? [] : [root], {
    cwd: root, stdio: 'inherit', env, timeout: 180_000,
  });
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`Smoke application failed (exit ${run.status}, signal ${run.signal ?? 'none'}). See ${outDir}.`);
  const summaryPath = path.join(outDir, 'summary.json');
  if (!existsSync(summaryPath)) throw new Error(`Smoke produced no summary: ${summaryPath}`);
  const result = JSON.parse(readFileSync(summaryPath, 'utf8'));
  const failures = validateSmokeSummary(result, { runId, mode: options.mode });
  for (const filename of result.screenshots ?? []) {
    if (typeof filename !== 'string' || path.basename(filename) !== filename || !filename.endsWith('.png')) {
      failures.push('Invalid screenshot filename in manifest.');
      continue;
    }
    const file = path.join(outDir, filename);
    if (!existsSync(file) || statSync(file).size === 0) failures.push(`Empty/missing screenshot: ${filename}`);
  }
  if (failures.length) throw new Error(failures.join('\n'));
  console.log(`${options.mode} smoke passed: ${result.screenshots.length} captures, file round-trip, three missions, no console warnings/errors.`);
  console.log(`Summary: ${summaryPath}`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
