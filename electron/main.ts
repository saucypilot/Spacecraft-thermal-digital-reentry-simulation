import { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } from 'electron';
import path from 'node:path';
import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const isDev = Boolean(process.env.VITE_DEV_SERVER_URL);
const isE2E = process.env.REENTRY_E2E === '1';
const smokeOut = process.env.REENTRY_SMOKE_OUT;
const isSmoke = isE2E && Boolean(smokeOut);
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
// Only the opt-in E2E main process can script file selections. Ordinary launches
// always use native dialogs; no extra renderer IPC or arbitrary filesystem API is exposed.
const smokeDialogs: { operation: 'save' | 'open'; filePath?: string; canceled?: boolean }[] = [];
function takeSmokeDialog(operation: 'save' | 'open') {
  const choice = smokeDialogs.shift();
  if (!choice || choice.operation !== operation) throw new Error(`Unexpected smoke ${operation} dialog`);
  return { canceled: choice.canceled ?? false, filePath: choice.filePath, filePaths: choice.filePath ? [choice.filePath] : [] };
}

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

/** Exercise the real preload/IPC/disk path with deterministic picker selections. */
async function verifySmokeFiles(win: BrowserWindow, outDir: string) {
  const directory = path.join(outDir, 'files');
  await fs.mkdir(directory, { recursive: true });
  const scenarioPath = path.join(directory, 'scenario.json');
  const csvPath = path.join(directory, 'telemetry.csv');
  await win.webContents.executeJavaScript(`(async () => {
    await window.__reentryTest.applyPreset('skip-entry');
    window.__reentryTest.setPlaying(false);
  })()`);
  const expected = await win.webContents.executeJavaScript('window.__reentryTest.getScenario()');
  smokeDialogs.push({ operation: 'save', filePath: scenarioPath });
  await win.webContents.executeJavaScript('window.__reentryTest.saveScenario()');
  const saved = JSON.parse(await fs.readFile(scenarioPath, 'utf8'));
  if (saved.format !== 'reentry.scenario/1' || JSON.stringify(saved.scenario) !== JSON.stringify(expected)) {
    throw new Error('Saved scenario does not match the applied scheduled scenario');
  }
  smokeDialogs.push({ operation: 'save', filePath: csvPath });
  await win.webContents.executeJavaScript('window.__reentryTest.exportCsv()');
  const csv = (await fs.readFile(csvPath, 'utf8')).trimEnd().split('\n');
  const state = await win.webContents.executeJavaScript('window.__reentryTest.getState()');
  if (!csv.slice(0, 3).every(line => line.startsWith('#')) ||
      csv[3] !== 't_s,altitude_km,velocity_m_s,mach,gamma_deg,dynamic_pressure_pa,q_conv_W_m2,q_rad_W_m2,q_total_W_m2,heat_load_MJ_m2,surface_temp_K,backface_temp_K,recession_mm,remaining_ablator_mm,mass_loss_kg,load_factor_g,shock_standoff_m' ||
      csv.length !== state.samples + 4 ||
      !csv.slice(4).every(line => line.split(',').length === 17 && line.split(',').every(value => Number.isFinite(Number(value))))) {
    throw new Error('Exported CSV rows, units header or values are invalid');
  }
  await win.webContents.executeJavaScript("window.__reentryTest.applyPreset('leo-return')");
  smokeDialogs.push({ operation: 'open', filePath: scenarioPath });
  await win.webContents.executeJavaScript('window.__reentryTest.loadScenario()');
  const loaded = await win.webContents.executeJavaScript('window.__reentryTest.getScenario()');
  if (JSON.stringify(loaded) !== JSON.stringify(expected)) throw new Error('Scenario load round-trip lost fields or bank schedule');
  smokeDialogs.push({ operation: 'save', canceled: true });
  await win.webContents.executeJavaScript('window.__reentryTest.saveScenario()');
  smokeDialogs.push({ operation: 'open', canceled: true });
  await win.webContents.executeJavaScript('window.__reentryTest.loadScenario()');
  const canceled = await win.webContents.executeJavaScript('window.__reentryTest.getState()');
  if (canceled.error || !canceled.samples || canceled.preset !== expected.preset) throw new Error('File cancellation changed simulation state');
  const malformedPath = path.join(directory, 'invalid.json');
  await fs.writeFile(malformedPath, '{not valid json', 'utf8');
  smokeDialogs.push({ operation: 'open', filePath: malformedPath });
  await win.webContents.executeJavaScript('window.__reentryTest.loadScenario()');
  const invalid = await win.webContents.executeJavaScript('window.__reentryTest.getState()');
  if (!invalid.error?.includes('not valid JSON') || !invalid.samples) throw new Error('Malformed file did not report an error and preserve the result');
  smokeDialogs.push({ operation: 'save', filePath: path.join(directory, 'missing-directory', 'cannot-save.json') });
  await win.webContents.executeJavaScript('window.__reentryTest.saveScenario()');
  const failedWrite = await win.webContents.executeJavaScript('window.__reentryTest.getState()');
  if (!failedWrite.error || !failedWrite.samples) throw new Error('Disk write failure did not preserve simulation state');
  if (smokeDialogs.length) throw new Error('Scripted file dialog was not consumed');
  await win.webContents.executeJavaScript(`(async () => {
    await window.__reentryTest.applyPreset('apollo-lunar');
    window.__reentryTest.setPlaying(false);
  })()`);
  return {
    roundTrip: true, csv: true, cancellation: true, malformed: true, writeFailure: true,
    dialogs: 'Scripted selections; native picker UI not automated',
    scenario: 'files/scenario.json', telemetry: 'files/telemetry.csv',
  };
}

async function runShellSmoke(win: BrowserWindow, outDir: string): Promise<void> {
  if (process.env.REENTRY_SMOKE_EXPECT_PACKAGED &&
      String(app.isPackaged) !== process.env.REENTRY_SMOKE_EXPECT_PACKAGED) {
    throw new Error('Smoke launched the wrong application mode');
  }
  win.setContentSize(1440, 900);
  // The smoke must wait for real worker data, not merely a mounted shell.
  await win.webContents.executeJavaScript(`(async () => {
      const deadline = Date.now() + 30000;
      while (!window.__reentryTest?.ready) {
        const state = window.__reentryTest?.getState();
        if (state?.error) throw new Error(state.error);
        if (Date.now() > deadline) throw new Error('Timed out waiting for simulation worker');
        await new Promise(resolve => setTimeout(resolve, 50));
      }
  })()`);
  await fs.mkdir(outDir, { recursive: true });
  const screenshots: string[] = [];
  const saveCapture = async (name: string, image: Electron.NativeImage) => {
    await fs.writeFile(path.join(outDir, name), image.toPNG());
    screenshots.push(name);
  };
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
    const about = document.querySelector('dialog[aria-labelledby="about-title"], dialog.about-dialog');
    if (!about?.open || !about.textContent.includes('not certified CFD')) throw new Error('About dialog failed');
    about.dispatchEvent(new Event('cancel', { cancelable: true }));
    await settle();
    const aboutStillOpen = document.querySelector('dialog[aria-labelledby="about-title"], dialog.about-dialog');
    if (aboutStillOpen?.open) throw new Error('About close failed');
    const setupTrigger = document.querySelector('[aria-controls="mission-drawer"]');
    const drawer = document.querySelector('#mission-drawer');
    if (!setupTrigger || !drawer) throw new Error('Mission setup drawer controls missing');
    const drawerOpen = () => drawer.classList.contains('is-open') || (drawer.matches?.('dialog') && drawer.open);
    const drawerButton = (label) => {
      const form = drawer.querySelector('form');
      return [...(form ?? drawer).querySelectorAll('button')].find((node) => node.textContent?.trim().replace(/\\s+/g, ' ') === label);
    };
    const fieldById = (id) => {
      const form = drawer.querySelector('form');
      return (form ?? drawer).querySelector('#' + id);
    };
    const setFieldValue = (control, value) => {
      const proto = control instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
        : control instanceof HTMLSelectElement ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
      const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
      descriptor?.set?.call(control, String(value));
      control.dispatchEvent(new Event('input', { bubbles: true }));
      control.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const waitFor = async (predicate, label, timeoutMs = 30000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (predicate()) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error(label);
    };
    const waitForReady = async (label) => {
      await waitFor(() => hooks.ready && !!hooks.getScenario() && !hooks.getState().loading, label);
      await settle();
    };

    await hooks.applyPreset('apollo-lunar');
    await waitForReady('Apollo preset did not load for drawer test');
    hooks.setPlaying(false);
    hooks.seek(hooks.getState().peakTime);
    await settle();

    setupTrigger.click();
    await settle();
    if (!drawerOpen()) throw new Error('Drawer did not open');
    if (!drawer.querySelector('form')) throw new Error('Mission setup form did not mount');

    let applyBtn = drawerButton('Apply & re-run');
    let resetBtn = drawerButton('Reset to preset');
    if (!applyBtn || !resetBtn) throw new Error('Drawer action controls missing (expected Reset to preset / Apply & re-run)');

    // #mission-velocity is km/s in UI; store scenario uses SI m/s.
    let velocityField = fieldById('mission-velocity');
    if (!(velocityField instanceof HTMLInputElement)) throw new Error('Drawer velocity field missing for draft/apply test');
    const appliedBefore = hooks.getScenario();
    const originalVelocityKmS = Number(velocityField.value);
    if (!Number.isFinite(originalVelocityKmS)) throw new Error('Drawer velocity field did not expose numeric value');
    const originalVelocityMs = appliedBefore.entry.velocity;
    if (Math.abs(originalVelocityKmS * 1000 - originalVelocityMs) > 5) {
      throw new Error('Drawer velocity field not in expected km/s units (got ' + originalVelocityKmS + ' vs store ' + originalVelocityMs + ' m/s)');
    }

    // Draft isolation: edit draft, do not apply.
    setFieldValue(velocityField, (originalVelocityKmS + 0.123).toFixed(3));
    await settle();
    velocityField = fieldById('mission-velocity');
    if (Math.abs(Number(velocityField.value) - (originalVelocityKmS + 0.123)) > 0.01) {
      throw new Error('Drawer draft edit did not update velocity field');
    }
    if (hooks.getScenario().entry.velocity !== appliedBefore.entry.velocity) {
      throw new Error('Drawer draft edit leaked into applied scenario before apply');
    }

    // Discard/cancel should not apply draft.
    key('Escape');
    await settle();
    if (drawerOpen()) throw new Error('Escape did not close drawer');
    if (document.activeElement !== setupTrigger) throw new Error('Drawer close did not restore focus to setup trigger');
    if (hooks.getScenario().entry.velocity !== appliedBefore.entry.velocity) throw new Error('Discarded draft changed applied scenario');

    // Reopen: form remounts, draft must be reset to applied scenario.
    setupTrigger.click();
    await settle();
    if (!drawerOpen() || !drawer.querySelector('form')) throw new Error('Drawer did not reopen');
    velocityField = fieldById('mission-velocity');
    if (!(velocityField instanceof HTMLInputElement) || Math.abs(Number(velocityField.value) - originalVelocityKmS) > 0.01) {
      throw new Error('Discarded draft was not isolated after reopen');
    }
    setFieldValue(velocityField, Number(velocityField.max) + 1);
    await settle();
    if (velocityField.getAttribute('aria-invalid') !== 'true' || !drawerButton('Apply & re-run').disabled) {
      throw new Error('Out-of-range draft was not blocked');
    }

    // Reset to preset should restore the base preset values in the draft.
    setFieldValue(velocityField, (originalVelocityKmS + 0.321).toFixed(3));
    await settle();
    resetBtn = drawerButton('Reset to preset');
    if (!resetBtn) throw new Error('Reset to preset missing after reopen');
    resetBtn.click();
    await settle();
    velocityField = fieldById('mission-velocity');
    if (!(velocityField instanceof HTMLInputElement) || Math.abs(Number(velocityField.value) - originalVelocityKmS) > 0.01) {
      throw new Error('Reset to preset did not restore Apollo preset velocity draft');
    }

    // Real custom apply: change velocity, apply, verify applied scenario + autoplay restart + sync.
    const customVelocityKmS = Number((originalVelocityKmS + 0.25).toFixed(3));
    setFieldValue(velocityField, customVelocityKmS);
    await settle();
    applyBtn = drawerButton('Apply & re-run');
    if (!applyBtn) throw new Error('Apply & re-run missing before custom apply');
    applyBtn.click();
    const restart = hooks.getState();
    if (!restart.loading || restart.time !== 0) throw new Error('Custom Apply did not reset to entry');
    await waitForReady('Custom apply did not finish');
    const appliedCustom = hooks.getScenario();
    if (appliedCustom.preset !== 'custom') throw new Error('Custom apply did not mark scenario as custom');
    if (Math.abs(appliedCustom.entry.velocity - customVelocityKmS * 1000) > 5) {
      throw new Error('Custom apply did not update applied velocity (expected ~' + (customVelocityKmS * 1000) + ', got ' + appliedCustom.entry.velocity + ')');
    }
    const stateAfterApply = hooks.getState();
    if (!stateAfterApply.playing) throw new Error('Custom apply did not restart autoplay');
    // Pause immediately after observing autoplay restart so downstream checks are deterministic.
    hooks.setPlaying(false);
    hooks.seek(0);
    await settle();
    const rangeAfterApply = document.querySelector('input[aria-label="Mission time"]');
    if (!rangeAfterApply || Math.abs(Number(rangeAfterApply.value)) > 0.05) {
      throw new Error('Timeline did not synchronize after custom apply/seek-to-start');
    }
    const hudAlt = document.querySelector('[data-earth-altitude]')?.textContent;
    const telemAlt = document.querySelectorAll('.tile__value')[0]?.textContent;
    if (!hudAlt || hudAlt !== telemAlt) throw new Error('Earth HUD did not synchronize after custom apply');

    // Focus restoration after normal close path: reopen then close via Close button.
    setupTrigger.click();
    await settle();
    if (!drawerOpen() || !drawer.querySelector('form')) throw new Error('Drawer did not open for close-button focus test');
    const closeBtnNow = drawerButton('Close') ?? drawer.querySelector('button[aria-label*="Close"]');
    closeBtnNow?.click();
    await settle();
    if (drawerOpen()) throw new Error('Close button did not close drawer');
    if (document.activeElement !== setupTrigger) throw new Error('Close button did not restore focus to setup trigger');

    // Scheduled bank retained/overridden.
    await hooks.applyPreset('skip-entry');
    await waitForReady('Skip-entry preset did not load for bank schedule test');
    hooks.setPlaying(false);
    await settle();
    const skipApplied = hooks.getScenario();
    if (!Array.isArray(skipApplied.entry.bankSchedule) || skipApplied.entry.bankSchedule.length === 0) {
      throw new Error('Skip-entry preset missing bank schedule');
    }
    setupTrigger.click();
    await settle();
    if (!drawerOpen() || !drawer.querySelector('form')) throw new Error('Drawer did not open for bank schedule test');

    // Retain schedule by default: applying without schedule override should keep schedule.
    const retainApply = drawerButton('Apply & re-run');
    if (!retainApply) throw new Error('Apply & re-run missing during bank retain test');
    retainApply.click();
    await waitForReady('Skip-entry apply did not finish');
    const skipAfterRetain = hooks.getScenario();
    if (!Array.isArray(skipAfterRetain.entry.bankSchedule) || skipAfterRetain.entry.bankSchedule.length === 0) {
      throw new Error('Scheduled bank was not retained when no override was made');
    }

    // Override path: constant-bank checkbox overrides schedule.
    setupTrigger.click();
    await settle();
    if (!drawerOpen() || !drawer.querySelector('form')) throw new Error('Drawer did not reopen for bank override test');
    const constantBank = drawer.querySelector('.mission-drawer__bank input[type="checkbox"]');
    if (!(constantBank instanceof HTMLInputElement)) {
      throw new Error('Constant-bank override checkbox missing for scheduled-bank scenario');
    }
    if (!constantBank.checked) {
      constantBank.click();
      await settle();
    }
    const bankAngleField = fieldById('mission-bankAngleDeg');
    if (!(bankAngleField instanceof HTMLInputElement) || bankAngleField.disabled) {
      throw new Error('Bank angle field was not enabled for constant-bank override');
    }
    const overrideBankAngle = Number(bankAngleField.value) + 10;
    setFieldValue(bankAngleField, overrideBankAngle);
    await settle();
    const overrideApply = drawerButton('Apply & re-run');
    if (!overrideApply) throw new Error('Apply & re-run missing during bank override test');
    overrideApply.click();
    await waitForReady('Bank override apply did not finish');
    const skipAfterOverride = hooks.getScenario();
    if (Array.isArray(skipAfterOverride.entry.bankSchedule) && skipAfterOverride.entry.bankSchedule.length > 0) {
      throw new Error('Bank schedule override did not clear the schedule');
    }
    if (Math.abs(skipAfterOverride.entry.bankAngleDeg - overrideBankAngle) > 0.01) {
      throw new Error('Constant bank override did not apply edited bank angle (expected ' + overrideBankAngle + ', got ' + skipAfterOverride.entry.bankAngleDeg + ')');
    }

    // Restore expected baseline for downstream smoke checks.
    await hooks.applyPreset('apollo-lunar');
    await waitForReady('Apollo preset did not reload after drawer test');
    hooks.setPlaying(false);
    hooks.seek(hooks.getState().peakTime);
    await settle();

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
  const files = await verifySmokeFiles(win, outDir);
  const performance = await win.webContents.executeJavaScript(`(async () => {
    const hooks = window.__reentryTest;
    hooks.seek(hooks.getState().peakTime);
    hooks.setPlaying(true);
    const times = [];
    await new Promise(resolve => {
      const frame = time => {
        times.push(time);
        if (times.length === 91) resolve();
        else requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    hooks.setPlaying(false);
    return { frames: 90, fps: 90000 / (times.at(-1) - times[0]), dpr: devicePixelRatio };
  })()`);
  // Capture the actual full cockpit, not just telemetry values, for every mission/phase.
  for (const preset of ['apollo-lunar', 'leo-return', 'skip-entry']) {
    await win.webContents.executeJavaScript(`window.__reentryTest.applyPreset(${JSON.stringify(preset)})`);
    for (const phase of ['entry', 'peak-heating', 'late']) {
      await win.webContents.executeJavaScript(`(async (phase) => {
        const hooks = window.__reentryTest;
        hooks.setPlaying(false);
        const { peakTime, duration } = hooks.getState();
        const time = phase === 'entry' ? 0 : phase === 'late' ? duration : peakTime;
        hooks.seek(time);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        for (const selector of ['.closeup-canvas canvas', '.earth-canvas canvas']) {
          const canvas = document.querySelector(selector);
          if (!canvas || Number(canvas.dataset.drawnTime) !== time) throw new Error('Stale capture: ' + selector);
        }
      })(${JSON.stringify(phase)})`);
      await new Promise(resolve => setTimeout(resolve, 150));
      await saveCapture(`${preset}-${phase}.png`, await win.webContents.capturePage());
    }
  }
  await win.webContents.executeJavaScript(`(async () => {
    const hooks = window.__reentryTest;
    await hooks.applyPreset('apollo-lunar');
    hooks.setPlaying(false);
    hooks.seek(hooks.getState().peakTime);
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  })()`);
  // Renderer rAF settles the DOM; allow the GPU compositor to present before capturePage.
  await new Promise((resolve) => setTimeout(resolve, 150));
  const wideLayout = await win.webContents.executeJavaScript(`({
    width: innerWidth, height: innerHeight, horizontalOverflow: document.documentElement.scrollWidth > innerWidth
  })`);
  if (wideLayout.width !== 1440 || wideLayout.height !== 900 || wideLayout.horizontalOverflow) {
    throw new Error('Wide layout does not fit the requested 1440×900 content viewport');
  }
  const image = await win.webContents.capturePage();
  await saveCapture('shell.png', image);
  await saveCapture('layout-wide.png', image);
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
    await saveCapture(`closeup-${phase}.png`, closeup);
    if (phase !== 'peak-side') {
      const globe = closeup.crop(earthRect);
      const bitmap = globe.toBitmap();
      let blues = 0;
      for (let i = 0; i < bitmap.length; i += 20) {
        if (bitmap[i] > 60 && bitmap[i] > bitmap[i + 2] + 15) blues++;
      }
      if (blues < 1000) throw new Error(`Earth globe missing in ${phase} capture`);
      await saveCapture(`earth-${phase}.png`, globe);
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
    await saveCapture(`earth-skip-${scale}.png`, skip);
  }
  await win.webContents.executeJavaScript(`(async () => {
    document.querySelector('.earth-controls button:first-child').click();
    const hooks = window.__reentryTest;
    await hooks.applyPreset('apollo-lunar');
    hooks.setPlaying(false);
    hooks.seek(hooks.getState().peakTime);
  })()`);
  win.setContentSize(1180, 720);
  await new Promise((resolve) => setTimeout(resolve, 150));
  const compact = await win.webContents.capturePage();
  await saveCapture('compact.png', compact);
  await saveCapture('layout-compact.png', compact);
  await win.webContents.executeJavaScript(`(async () => {
    const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const trigger = document.querySelector('[aria-controls="mission-drawer"]');
    trigger?.click();
    await settle();
    const drawer = document.querySelector('#mission-drawer');
    const open = drawer && (drawer.classList.contains('is-open') || (drawer.matches?.('dialog') && drawer.open));
    if (!open) throw new Error('Drawer did not open for compact capture');
    await Promise.all(drawer.getAnimations().map(animation => animation.finished.catch(() => {})));
    const rect = drawer.getBoundingClientRect();
    if (rect.left < 0 || rect.right > innerWidth + 1 || rect.bottom > innerHeight + 1) {
      throw new Error('Mission drawer overflows the compact viewport: ' + JSON.stringify({
        left: rect.left, right: rect.right, bottom: rect.bottom, width: innerWidth, height: innerHeight
      }));
    }
  })()`);
  await new Promise((resolve) => setTimeout(resolve, 280));
  const compactDrawer = await win.webContents.capturePage();
  await saveCapture('compact-drawer.png', compactDrawer);
  await win.webContents.executeJavaScript(`(async () => {
    const settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const drawer = document.querySelector('#mission-drawer');
    const closeBtn = drawer?.querySelector('button[aria-label*="Close mission setup"], button[aria-label*="Close"]');
    if (closeBtn instanceof HTMLButtonElement) closeBtn.click();
    else window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
  })()`);
  await new Promise((resolve) => setTimeout(resolve, 150));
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
    status: 'passed',
    runId: process.env.REENTRY_SMOKE_RUN_ID ?? 'manual',
    packaged: app.isPackaged,
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    info,
    layouts: { wide: wideLayout, compact: info.viewport },
    integration,
    files,
    performance,
    screenshots,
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
  await saveCapture('tps-limits.png', profileImage);
  const warnings = consoleLog.filter(entry => ['warning', 'warn', 'error', 'level-2', 'level-3'].includes(entry.level));
  if (warnings.length) throw new Error(`Renderer produced ${warnings.length} console warnings/errors`);
  if (info.horizontalOverflow || info.viewport.w !== 1180 || info.viewport.h !== 720) {
    throw new Error('Compact layout does not fit the requested 1180×720 content viewport');
  }
  await fs.writeFile(path.join(outDir, 'shell.json'), JSON.stringify(result, null, 2));
  await fs.writeFile(path.join(outDir, 'summary.json'), JSON.stringify(result, null, 2));
  console.log(`Smoke evidence saved to ${outDir} (${performance.fps.toFixed(1)} fps observed)`);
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
    if (isSmoke && smokeOut) void runShellSmoke(win, smokeOut).catch(async (error) => {
      console.error('Smoke integration failed:', error);
      await fs.mkdir(smokeOut, { recursive: true }).then(() => fs.writeFile(path.join(smokeOut, 'summary.json'), JSON.stringify({
        status: 'failed',
        runId: process.env.REENTRY_SMOKE_RUN_ID ?? 'manual',
        packaged: app.isPackaged,
        error: error instanceof Error ? error.stack : String(error),
        console: consoleLog,
      }, null, 2))).catch((writeError) => console.error('Could not save failure evidence:', writeError));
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
    const { canceled, filePath } = isSmoke ? takeSmokeDialog('save') : await dialog.showSaveDialog(mainWindow, {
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
    const { canceled, filePaths } = isSmoke ? takeSmokeDialog('open') : await dialog.showOpenDialog(mainWindow, {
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
