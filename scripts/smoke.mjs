// Launches the built app (dist/ + dist-electron/) in smoke mode and reports the shell capture.
// Usage: npm run smoke   (run `npm run build` first, or use `npm run smoke -- --build`)
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'artifacts', 'smoke');

if (process.argv.includes('--build')) {
  const build = spawnSync('npm', ['run', 'build'], {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

if (!existsSync(path.join(root, 'dist-electron', 'main.js')) || !existsSync(path.join(root, 'dist', 'index.html'))) {
  console.error('Build output missing. Run `npm run build` first.');
  process.exit(1);
}

rmSync(outDir, { recursive: true, force: true });

const run = spawnSync(electronPath, ['.'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, REENTRY_E2E: '1', REENTRY_SMOKE_OUT: outDir },
  timeout: 90_000,
});

const jsonPath = path.join(outDir, 'shell.json');
if (!existsSync(jsonPath)) {
  console.error(`Smoke run produced no result (exit ${run.status}).`);
  process.exit(1);
}

const result = JSON.parse(readFileSync(jsonPath, 'utf8'));
const errors = (result.console ?? []).filter((c) => ['error', 'warning'].includes(String(c.level).toLowerCase()));
console.log(`\nSmoke screenshot: ${path.join(outDir, 'shell.png')}`);
console.log(`Console errors/warnings: ${errors.length}`);
for (const e of errors) console.log(`  [${e.level}] ${e.message}`);

const failed = run.status !== 0 || errors.length > 0 || result.info?.panelCount !== 3 ||
  result.info?.horizontalOverflow || result.integration?.missions?.length !== 3;
if (failed) {
  console.error('Smoke check FAILED');
  process.exit(1);
}
console.log('Smoke check passed.');
