// Standalone Electron entry point: never loads the app or takes its instance lock.
const { app, BrowserWindow, nativeImage } = require('electron');
const { readFileSync, writeFileSync } = require('node:fs');
const path = require('node:path');

if (!process.env.REENTRY_ICON_USER_DATA) {
  console.error('Run node scripts/make-icons.mjs instead.');
  app.exit(1);
} else {
  app.setPath('userData', process.env.REENTRY_ICON_USER_DATA);
  app.setPath('sessionData', process.env.REENTRY_ICON_USER_DATA);
  app.commandLine.appendSwitch('force-device-scale-factor', '1');
  app.commandLine.appendSwitch('disable-http-cache');

  const timeout = setTimeout(() => {
    console.error('Icon renderer timed out after 30 seconds.');
    app.exit(1);
  }, 30_000);

  app.whenReady().then(async () => {
    const root = path.resolve(__dirname, '..');
    const svg = readFileSync(path.join(root, 'build', 'icon.svg'), 'utf8');
    const window = new BrowserWindow({
      width: 1024,
      height: 1024,
      useContentSize: true,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        backgroundThrottling: false,
      },
    });
    // No scripts, subresources, navigation or network are needed to draw this SVG.
    window.webContents.session.webRequest.onBeforeRequest((details, callback) => {
      callback({ cancel: !details.url.startsWith('data:text/html,') });
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    const html = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>html,body{margin:0;width:1024px;height:1024px;overflow:hidden}svg{display:block}</style>${svg}`;
    await window.loadURL(`data:text/html,${encodeURIComponent(html)}`);
    const capture = await window.webContents.capturePage(
      { x: 0, y: 0, width: 1024, height: 1024 },
      { stayHidden: true, stayAwake: true },
    );
    if (capture.isEmpty()) throw new Error('Electron returned an empty image.');
    const png = capture.resize({ width: 1024, height: 1024, quality: 'best' }).toPNG();
    const decoded = nativeImage.createFromBuffer(png);
    const size = decoded.getSize();
    if (decoded.isEmpty() || size.width !== 1024 || size.height !== 1024) {
      throw new Error('Generated PNG failed Electron decoding/dimension validation.');
    }
    writeFileSync(path.join(root, 'build', 'icon.png'), png);
    clearTimeout(timeout);
    window.destroy();
    app.exit(0);
  }).catch((error) => {
    console.error(error);
    clearTimeout(timeout);
    app.exit(1);
  });
}
