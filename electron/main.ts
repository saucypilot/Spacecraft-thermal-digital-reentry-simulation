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
        const flux = Number(document.querySelector('[data-closeup-flux]')?.textContent);
        if (!Number.isFinite(flux) || flux !== parseFloat(values[4])) {
          throw new Error('Close-up HUD is not synchronized');
        }
        const earth = document.querySelector('.earth-canvas canvas');
        const altitude = document.querySelector('[data-earth-altitude]')?.textContent;
        const markerLabel = document.querySelector('.earth-marker-label')?.textContent;
        if (altitude !== values[0] || Number(earth?.dataset.drawnTime) !== time ||
            markerLabel !== 'ALT ' + values[0] + ' km · ' + values[1] + ' km/s') {
          throw new Error('Earth HUD and marker are not synchronized for ' + preset);
        }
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
    hooks.seek(0);
    key('Escape');
    await settle();
    if (document.querySelectorAll('.panel--hidden').length !== 0) throw new Error('Restore failed');
    const closeup = document.querySelector('[data-panel="left"]');
    const canvas = closeup.querySelector('canvas');
    if (!canvas || !canvas.clientWidth || closeup.querySelector('.closeup-status') ||
        Number(canvas.dataset.drawnTime) !== 0) {
      throw new Error('Close-up canvas did not recover after restore');
    }
    const normalWidth = canvas.width;
    closeup.querySelector('[aria-label="Maximize Close-up panel"]').click();
    await settle();
    if (canvas.width <= normalWidth) throw new Error('Maximized close-up did not resize');
    key('Escape');
    await settle();
    if (canvas.width !== normalWidth) throw new Error('Close-up did not resize after restore');
    hooks.seek(peakTime);
    await settle();
    return { missions, controls: true, state: hooks.getState() };
  })()`);
  // Renderer rAF settles the DOM; allow the GPU compositor to present before capturePage.
  await new Promise((resolve) => setTimeout(resolve, 150));
  const image = await win.webContents.capturePage();
  await fs.writeFile(path.join(outDir, 'shell.png'), image.toPNG());
  const earthRect: Electron.Rectangle = await win.webContents.executeJavaScript(`(() => {
    const { x, y, width, height } = document.querySelector('[data-panel="middle"]').getBoundingClientRect();
    return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
  })()`);
  for (const phase of ['entry', 'peak', 'late', 'peak-side'] as const) {
    await win.webContents.executeJavaScript(`(async (phase) => {
      const hooks = window.__reentryTest;
      const { peakTime, duration } = hooks.getState();
      const time = phase === 'entry' ? 0 : phase === 'late' ? duration : peakTime;
      hooks.seek(time);
      const camera = document.querySelector('.closeup-camera');
      const button = label => [...camera.querySelectorAll('button')].find(node => node.textContent === label);
      if (phase === 'peak-side') button('side').click();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const opacity = Number(document.querySelector('.closeup-glow').style.opacity);
      const hot = phase.startsWith('peak');
      if (hot ? opacity <= 0.2 : opacity >= 0.1) throw new Error('Unexpected shock intensity at ' + phase);
      const expectedCamera = phase === 'peak-side' ? 'side' : 'chase';
      if (button(expectedCamera).getAttribute('aria-pressed') !== 'true') throw new Error('Close-up camera did not switch');
      const canvas = document.querySelector('.closeup-canvas canvas');
      if (Number(canvas.dataset.drawnTime) !== time ||
          Number(canvas.dataset.cameraAzimuth) !== (expectedCamera === 'side' ? Math.PI / 2 : 0.87)) {
        throw new Error('Close-up did not draw the requested time and camera at ' + phase);
      }
    })(${JSON.stringify(phase)})`);
    await new Promise((resolve) => setTimeout(resolve, 150));
    const closeup = await win.webContents.capturePage();
    const { width, height } = closeup.getSize();
    const pixels = closeup.toBitmap();
    let hotPixels = 0;
    // Sample the left scene away from the readouts and legend (Windows bitmap is BGRA).
    for (let y = Math.round(height * 0.23); y < height * 0.74; y += 3) {
      for (let x = Math.round(width * 0.025); x < width * 0.34; x += 3) {
        const i = (y * width + x) * 4;
        if (pixels[i + 2] > 180 && pixels[i + 1] > 70 && pixels[i + 2] > pixels[i] + 40) hotPixels++;
      }
    }
    if (phase.startsWith('peak') ? hotPixels < 100 : hotPixels > 100) {
      throw new Error(`Unexpected plasma colors in ${phase} capture (${hotPixels} warm samples)`);
    }
    await fs.writeFile(path.join(outDir, `closeup-${phase}.png`), closeup.toPNG());
    if (phase !== 'peak-side') {
      const globe = closeup.crop(earthRect);
      const bitmap = globe.toBitmap();
      let blues = 0;
      for (let i = 0; i < bitmap.length; i += 20) {
        if (bitmap[i] > 60 && bitmap[i] > bitmap[i + 2] + 15) blues++;
      }
      if (blues < 1000) throw new Error(`Earth globe missing in ${phase} capture`);
      await fs.writeFile(path.join(outDir, `earth-${phase}.png`), globe.toPNG());
    }
  }
  await win.webContents.executeJavaScript(`(async () => {
    const camera = document.querySelector('.closeup-camera');
    const [chase, front, , reset] = camera.querySelectorAll('button');
    const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    front.click();
    await settle();
    if (front.getAttribute('aria-pressed') !== 'true') throw new Error('Front camera failed');
    const host = document.querySelector('.closeup-canvas');
    host.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
    await settle();
    if (Number(host.querySelector('canvas').dataset.cameraAzimuth) === 0 ||
        front.getAttribute('aria-pressed') !== 'false') throw new Error('Keyboard orbit failed');
    reset.click();
    await settle();
    if (chase.getAttribute('aria-pressed') !== 'true') throw new Error('Close-up camera reset failed');
  })()`);
  await win.webContents.executeJavaScript(`(async () => {
    const hooks = window.__reentryTest;
    const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const panel = document.querySelector('[data-panel="middle"]');
    const [exaggerated, trueScale, follow, reset] = panel.querySelectorAll('.earth-controls button');
    const host = panel.querySelector('.earth-canvas');
    const canvas = host.querySelector('canvas');
    const label = panel.querySelector('.earth-marker-label');
    const { peakTime, duration } = hooks.getState();
    hooks.seek(peakTime);
    await settle();
    if (label.hidden) throw new Error('Apollo peak marker label missing');
    const exaggeratedRadius = Number(canvas.dataset.markerRadius);
    const guide = panel.querySelector('.earth-interface');
    guide.click();
    await settle();
    if (canvas.dataset.interfaceVisible !== 'false') throw new Error('Entry interface did not hide');
    guide.click();
    await settle();
    if (canvas.dataset.interfaceVisible !== 'true') throw new Error('Entry interface did not restore');
    trueScale.click();
    await settle();
    const trueRadius = Number(canvas.dataset.markerRadius);
    if (canvas.dataset.scale !== 'true' || panel.querySelector('.earth-interface') ||
        Math.abs((exaggeratedRadius - 6.371) / (trueRadius - 6.371) - 12) > 0.001) {
      throw new Error('Earth True scale did not preserve actual altitude');
    }
    follow.click();
    hooks.seek(duration);
    await settle();
    if (canvas.dataset.following !== 'true' || Number(canvas.dataset.drawnTime) !== duration || label.hidden) {
      throw new Error('Earth Follow did not track the late descent');
    }
    exaggerated.click();
    await settle();
    if (canvas.dataset.following !== 'true') throw new Error('Changing scale lost Follow mode');
    reset.click();
    hooks.seek(peakTime);
    await settle();
    if (canvas.dataset.following !== 'false' || label.hidden) throw new Error('Earth reset did not refit the trajectory');
    for (let i = 0; i < 26; i++) {
      host.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
    }
    await settle();
    if (!label.hidden) throw new Error('Far-side capsule label is visible through Earth');
    reset.click();
    const normalWidth = canvas.width;
    panel.querySelector('[aria-label="Maximize Earth view panel"]').click();
    await settle();
    if (canvas.width <= normalWidth) throw new Error('Maximized Earth canvas did not resize');
    document.querySelector('[aria-label="Restore Earth view panel"]').click();
    await settle();
    if (canvas.width !== normalWidth || label.hidden) throw new Error('Restored Earth view is stale');
  })()`);
  for (const scale of ['exaggerated', 'true'] as const) {
    await win.webContents.executeJavaScript(`(async (scale) => {
      const hooks = window.__reentryTest;
      if (scale === 'exaggerated') await hooks.applyPreset('skip-entry');
      hooks.setPlaying(false);
      const apex = hooks.getSkipApexTime();
      if (apex === null) throw new Error('No skip-entry apex to capture');
      hooks.seek(apex);
      if (scale === 'true') document.querySelector('.earth-controls button:nth-child(2)').click();
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const canvas = document.querySelector('.earth-canvas canvas');
      if (Number(canvas.dataset.drawnTime) !== apex || canvas.dataset.scale !== scale) throw new Error('Skip apex frame is stale');
    })(${JSON.stringify(scale)})`);
    await new Promise((resolve) => setTimeout(resolve, 150));
    const skip = await win.webContents.capturePage(earthRect);
    await fs.writeFile(path.join(outDir, `earth-skip-${scale}.png`), skip.toPNG());
  }
  await win.webContents.executeJavaScript(`(async () => {
    document.querySelector('.earth-controls button:first-child').click();
    const hooks = window.__reentryTest;
    await hooks.applyPreset('apollo-lunar');
    hooks.setPlaying(false);
    hooks.seek(hooks.getState().peakTime);
  })()`);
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
  await fs.writeFile(path.join(outDir, 'shell.json'), JSON.stringify(result, null, 2));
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
