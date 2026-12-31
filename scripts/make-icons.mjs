// Run with Node from any CWD. Uses only the project's installed Electron.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';

const root = fileURLToPath(new URL('../', import.meta.url));
const tempRoot = process.platform === 'win32' && process.env.LOCALAPPDATA
  ? path.join(process.env.LOCALAPPDATA, 'Temp', 'opencode')
  : os.tmpdir();
mkdirSync(tempRoot, { recursive: true });
const profile = mkdtempSync(path.join(tempRoot, 'reentry-icons-'));

try {
  const env = { ...process.env, REENTRY_ICON_USER_DATA: profile };
  // Some Node-hosting tools set this; the child must run as Electron, not Node.
  delete env.ELECTRON_RUN_AS_NODE;
  const run = spawnSync(electronPath, [path.join(root, 'scripts', 'icon-main.cjs')], {
    cwd: root,
    env,
    stdio: 'inherit',
    timeout: 45_000,
    windowsHide: true,
  });
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`Icon renderer failed (${run.signal ?? run.status}).`);

  const png = readFileSync(path.join(root, 'build', 'icon.png'));
  if (png.length < 33 || png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
      png.toString('ascii', 12, 16) !== 'IHDR' ||
      png.readUInt32BE(16) !== 1024 || png.readUInt32BE(20) !== 1024) {
    throw new Error('Renderer did not produce a 1024×1024 PNG.');
  }
  console.log(`Generated build/icon.png (1024×1024, ${png.length} bytes).`);
} catch (error) {
  console.error(`Icon generation failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
