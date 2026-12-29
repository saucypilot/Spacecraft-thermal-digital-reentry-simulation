import { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const isDev = Boolean(process.env.VITE_DEV_SERVER_URL);
const isE2E = process.env.REENTRY_E2E === '1';
const smokeOut = process.env.REENTRY_SMOKE_OUT;
const APP_ORIGIN = 'app://reentry';
const distDir = path.join(__dirname, '..', 'dist');
const preloadPath = path.join(__dirname, 'preload.js');

interface SaveTextRequest {
  title: string;
  defaultPath: string;
  filters?: { name: string; extensions: string[] }[];
  content: string;
}

interface OpenTextRequest {
  title: string;
  filters?: { name: string; extensions: string[] }[];
}

interface ConsoleRecord {
  level: string;
  message: string;
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true },
  },
]);

let mainWindow: BrowserWindow | null = null;
const consoleLog: ConsoleRecord[] = [];

function registerAppProtocol(): void {
  protocol.handle('app', async (request) => {
    try {
      const url = new URL(request.url);
      let rel = decodeURIComponent(url.pathname);
      if (rel === '/' || rel === '') rel = '/index.html';
      const filePath = path.normalize(path.join(distDir, rel));
      const relative = path.relative(distDir, filePath);
      if (relative.startsWith('..') || path.isAbsolute(relative)) {
        return new Response('Forbidden', { status: 403 });
      }
      return await net.fetch(pathToFileURL(filePath).toString());
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

function attachConsoleCapture(win: BrowserWindow): void {
  win.webContents.on('console-message', (...args: unknown[]) => {
    // Electron >= 32 emits a single event object; older versions used positional args.
    const first = args[0] as { level?: string; message?: string } | undefined;
    const message = first?.message ?? (typeof args[2] === 'string' ? (args[2] as string) : '');
    const level = first?.level ?? (typeof args[1] === 'number' ? `level-${args[1]}` : 'info');
    if (message) consoleLog.push({ level: String(level), message });
  });
}

async function runShellSmoke(win: BrowserWindow, outDir: string): Promise<void> {
  // The smoke must wait for real worker data, not merely a mounted shell.
  try {
    await win.webContents.executeJavaScript(`(async () => {
      const deadline = Date.now() + 30000;
      while (!window.__reentryTest?.ready) {
        const state = window.__reentryTest?.getState();
        if (state?.error) throw new Error(state.error);
        if (Date.now() > deadline) throw new Error('Timed out waiting for simulation worker');
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    })()`);
  } catch (error) {
    console.error('Simulation bootstrap failed:', error);
    app.exit(1);
    return;
  }
  await fs.mkdir(outDir, { recursive: true });
  const integration = await win.webContents.executeJavaScript(`(async () => {
    const hooks = window.__reentryTest;
    const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const missions = [];
    for (const preset of ['apollo-lunar', 'leo-return', 'skip-entry']) {
      await hooks.applyPreset(preset);
      if (!hooks.ready) throw new Error('Preset did not produce data: ' + preset);
      hooks.setPlaying(false);
      const state = hooks.getState();
      const phases = [];
      for (const time of [0, state.peakTime, state.duration]) {
        hooks.seek(time);
        await settle();
        const values = [...document.querySelectorAll('.tile__value')].map(el => el.textContent);
        if (values.length !== 6 || values.some(value => !value || value.includes('—') || value.includes('NaN'))) {
          throw new Error('Missing telemetry for ' + preset + ' at ' + time);
        }
        const range = document.querySelector('input[aria-label="Mission time"]');
        if (!range || Math.abs(Number(range.value) - time) > 0.01) throw new Error('Timeline is not synchronized');
        phases.push({ time, values });
      }
      const marker = document.querySelector('.mission-event[title*="Peak"]');
      if (!marker) throw new Error('Missing peak-heating event marker');
      marker.click();
      await settle();
      const afterClick = hooks.getState();
      if (afterClick.playing || Math.abs(afterClick.time - state.peakTime) > 0.01) throw new Error('Marker seek failed');
      missions.push({ preset, duration: state.duration, samples: state.samples, events: state.events, phases });
    }
    await hooks.applyPreset('apollo-lunar');
    hooks.setPlaying(false);
    hooks.seek(hooks.getState().peakTime);
    await settle();
    const peakTime = hooks.getState().time;
    const key = (key, options = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...options }));
    key('ArrowRight');
    if (hooks.getState().time <= peakTime) throw new Error('Keyboard seek failed');
    key('Home');
    if (hooks.getState().time !== 0) throw new Error('Keyboard Home failed');
    key('End');
    if (hooks.getState().time !== hooks.getState().duration) throw new Error('Keyboard End failed');
    key(' ', { code: 'Space' });
    if (!hooks.getState().playing) throw new Error('Keyboard play failed');
    key(' ', { code: 'Space', repeat: true });
    if (!hooks.getState().playing) throw new Error('Repeated Space toggled playback');
    const range = document.querySelector('input[aria-label="Mission time"]');
    range.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    range.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    if (hooks.getState().playing) throw new Error('Scrubbing did not stay paused');
    range.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true }));
    if (hooks.getState().playing) throw new Error('Shortcut intercepted focused input');
    document.querySelector('[aria-label="About REENTRY"]').click();
    await settle();
    const about = document.querySelector('dialog');
    if (!about?.open || !about.textContent.includes('not certified CFD')) throw new Error('About dialog failed');
    about.dispatchEvent(new Event('cancel', { cancelable: true }));
    await settle();
    if (document.querySelector('dialog')) throw new Error('About close failed');
    document.querySelector('[aria-controls="mission-drawer"]').click();
    await settle();
    if (!document.querySelector('.drawer.is-open')) throw new Error('Drawer did not open');
    key('Escape');
    await settle();
    if (document.querySelector('.drawer.is-open')) throw new Error('Escape did not close drawer');
    document.querySelector('[data-panel="right"] .panel-actions button').click();
    await settle();
    if (document.querySelectorAll('.panel--hidden').length !== 2) throw new Error('Maximize failed');
    key('Escape');
    await settle();
    if (document.querySelectorAll('.panel--hidden').length !== 0) throw new Error('Restore failed');
    hooks.seek(peakTime);
    await settle();
    return { missions, controls: true, state: hooks.getState() };
  })()`);
  const image = await win.webContents.capturePage();
  await fs.writeFile(path.join(outDir, 'shell.png'), image.toPNG());
  win.setSize(1180, 720);
  await new Promise((resolve) => setTimeout(resolve, 150));
  const compact = await win.webContents.capturePage();
  await fs.writeFile(path.join(outDir, 'compact.png'), compact.toPNG());
  const info = await win.webContents.executeJavaScript(`(() => {
    const rect = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    };
    return {
      title: document.title,
      viewport: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio },
      overflow: { bodyW: document.body.scrollWidth, bodyH: document.body.scrollHeight, innerW: innerWidth, innerH: innerHeight },
      panels: {
        topbar: rect('.topbar'),
        left: rect('[data-panel="left"]'),
        middle: rect('[data-panel="middle"]'),
        right: rect('[data-panel="right"]'),
        timeline: rect('.timeline'),
      },
      panelCount: document.querySelectorAll('[data-panel]').length,
      bridge: typeof window.reentry,
      brand: document.querySelector('.brand-name')?.textContent ?? null,
      horizontalOverflow: document.documentElement.scrollWidth > innerWidth,
      charts: document.querySelectorAll('.telemetry svg').length,
    };
  })()`);
  const result = {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    info,
    integration,
    console: consoleLog,
  };
  await fs.writeFile(path.join(outDir, 'shell.json'), JSON.stringify(result, null, 2));
  await win.webContents.executeJavaScript(`(async () => {
    const host = document.querySelector('[data-panel="right"] .panel-body');
    const profile = document.querySelector('.telemetry-tps');
    profile.scrollIntoView({ block: 'start', behavior: 'instant' });
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (host.scrollTop <= 0) throw new Error('Telemetry panel cannot scroll to TPS profile');
  })()`);
  await new Promise((resolve) => setTimeout(resolve, 150));
  const profileImage = await win.webContents.capturePage();
  await fs.writeFile(path.join(outDir, 'tps-limits.png'), profileImage.toPNG());
  console.log(JSON.stringify(result, null, 2));
  app.quit();
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1180,
    minHeight: 720,
    show: false,
    backgroundColor: '#04060a',
    title: 'REENTRY',
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false,
      spellcheck: false,
    },
  });

  attachConsoleCapture(win);

  win.once('ready-to-show', () => {
    win.show();
    if (isE2E) {
      win.setAlwaysOnTop(true);
      win.focus();
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    const allowed = isDev ? url.startsWith(process.env.VITE_DEV_SERVER_URL as string) : url.startsWith(APP_ORIGIN);
    if (!allowed) event.preventDefault();
  });

  win.webContents.once('did-finish-load', () => {
    if (smokeOut) void runShellSmoke(win, smokeOut).catch((error) => {
      console.error('Smoke integration failed:', error);
      app.exit(1);
    });
  });

  if (isDev) {
    const devUrl = process.env.VITE_DEV_SERVER_URL as string;
    void win.loadURL(`${devUrl}${isE2E ? '?e2e=1' : ''}`);
  } else {
    void win.loadURL(`${APP_ORIGIN}/index.html${isE2E ? '?e2e=1' : ''}`);
  }

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  return win;
}

function registerIpc(): void {
  ipcMain.handle('reentry:app-info', () => ({
    name: app.getName(),
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform,
  }));

  ipcMain.handle('reentry:save-text', async (_event, req: SaveTextRequest) => {
    if (!mainWindow) return { saved: false };
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: req.title,
      defaultPath: req.defaultPath,
      filters: req.filters,
    });
    if (canceled || !filePath) return { saved: false };
    try {
      await fs.writeFile(filePath, req.content, 'utf8');
      return { saved: true, path: filePath };
    } catch (error) {
      return { saved: false, error: error instanceof Error ? error.message : String(error) };
    }
  });

  ipcMain.handle('reentry:open-text', async (_event, req: OpenTextRequest) => {
    if (!mainWindow) return { opened: false };
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: req.title,
      properties: ['openFile'],
      filters: req.filters,
    });
    const filePath = filePaths[0];
    if (canceled || !filePath) return { opened: false };
    try {
      const content = await fs.readFile(filePath, 'utf8');
      return { opened: true, path: filePath, content };
    } catch (error) {
      return { opened: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    registerAppProtocol();
    registerIpc();
    mainWindow = createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
