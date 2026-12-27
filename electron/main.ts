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
  await new Promise((resolve) => setTimeout(resolve, 1600));
  await fs.mkdir(outDir, { recursive: true });
  const image = await win.webContents.capturePage();
  await fs.writeFile(path.join(outDir, 'shell.png'), image.toPNG());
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
    };
  })()`);
  const result = {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    info,
    console: consoleLog,
  };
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
    if (smokeOut) void runShellSmoke(win, smokeOut);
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
