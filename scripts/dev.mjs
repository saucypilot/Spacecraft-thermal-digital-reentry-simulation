// Dev orchestrator: Vite dev server (in-process) + Electron compile + Electron launch.
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import electronPath from 'electron';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 5173;
const URL = `http://localhost:${PORT}`;

const server = await createServer({ root, server: { port: PORT, strictPort: true } });
await server.listen();
server.printUrls();

const tsc = spawnSync(
  process.execPath,
  [path.join(root, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', 'tsconfig.electron.json'],
  { cwd: root, stdio: 'inherit' },
);
if (tsc.status !== 0) {
  await server.close();
  process.exit(tsc.status ?? 1);
}

const child = spawn(electronPath, ['.'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, VITE_DEV_SERVER_URL: URL },
});

child.on('exit', async (code) => {
  await server.close();
  process.exit(code ?? 0);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    child.kill();
  });
}
