'use strict';

const {
  app, BrowserWindow, ipcMain, globalShortcut, nativeImage, Menu, Tray, dialog, screen, shell
} = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { Worker } = require('worker_threads');

const {
  DEFAULT_VOICE,
  getAllVoices,
  resolveVoiceId,
  parseVoiceRef,
  resolveKokoroBlendVoice,
  clampBlendRatio
} = require('./src/voices');
const {
  parseAccelerator,
  sanitizeSoundboard,
  buildCacheKey,
  pushHistory,
  clampWindowBounds
} = require('./src/helpers');

const {
  listSapiVoices,
  synthesizeSapi,
  stopSapiHost
} = require('./src/sapi-host');
const APP_TITLE = 'Voice Bot';
const SPEAK_HOTKEY = 'CommandOrControl+Shift+Space';
const DEFAULT_STOP_HOTKEY = 'CommandOrControl+Shift+0';
const DEFAULT_SKIP_HOTKEY = 'CommandOrControl+Shift+F9';
const CACHE_MAX_FILES = 300;

let store;
let mainWindow = null;
let tray = null;
let isQuitting = false;

// ---------------------------------------------------------------------------
// Local Neural TTS Worker (Kokoro-82M FP32 + Supertonic TTS-2 44.1 kHz)
// ---------------------------------------------------------------------------

let ttsWorker = null;
let engineStatus = { engine: 'kokoro', state: 'loading', loadMs: null, error: null };
let nextJobId = 1;
const pendingJobs = new Map();

// Background soundboard pre-caching state
let precacheTimer = null;
let precacheRunning = false;
let precacheToken = 0;

function getResourcePath(folder) {
  return app.isPackaged
    ? path.join(process.resourcesPath, folder)
    : path.join(__dirname, 'resources', folder);
}

function sendToRenderer(channel, ...args) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, ...args);
  }
}

function setEngineStatus(next) {
  engineStatus = { ...engineStatus, ...next };
  sendToRenderer('engine-status', engineStatus);
}

function failAllPending(err) {
  for (const [id, pending] of pendingJobs.entries()) {
    pendingJobs.delete(id);
    fs.unlink(pending.partFile, () => {});
    pending.reject(err);
  }
}

function cacheDir() {
  return path.join(app.getPath('userData'), 'tts-cache');
}

function pruneCache() {
  setImmediate(() => {
    try {
      const dir = cacheDir();
      if (!fs.existsSync(dir)) {
        return;
      }
      const entries = fs.readdirSync(dir).map(name => {
        const full = path.join(dir, name);
        return { name, full, mtime: fs.statSync(full).mtimeMs };
      });
      entries.filter(e => e.name.endsWith('.part') && Date.now() - e.mtime > 600000)
        .forEach(e => fs.unlink(e.full, () => {}));
      entries.filter(e => e.name.endsWith('.wav') || e.name.endsWith('.mp3'))
        .sort((a, b) => b.mtime - a.mtime)
        .slice(CACHE_MAX_FILES)
        .forEach(e => fs.unlink(e.full, () => {}));
    } catch (err) {
      console.error('Cache prune failed:', err.message);
    }
  });
}

function hasActiveUserJobs() {
  for (const pending of pendingJobs.values()) {
    if (!pending.background) {
      return true;
    }
  }
  return false;
}

function startTtsWorker() {
  if (ttsWorker) {
    return ttsWorker;
  }

  setEngineStatus({ engine: 'kokoro', state: 'loading', error: null });

  const worker = new Worker(path.join(__dirname, 'src', 'tts-worker.js'), {
    workerData: {
      kokoroDir: getResourcePath('kokoro-model')
    }
  });

  worker.on('message', (msg) => {
    if (!msg || typeof msg !== 'object') {
      return;
    }
    if (msg.type === 'status') {
      setEngineStatus({
        engine: msg.engine || engineStatus.engine,
        state: msg.state,
        loadMs: msg.loadMs ?? engineStatus.loadMs,
        error: msg.error || null
      });
      if (msg.state === 'ready') {
        scheduleSoundboardPrecache(1500);
      }
    } else if (msg.type === 'result') {
      const pending = pendingJobs.get(msg.id);
      if (!pending) {
        return;
      }
      pendingJobs.delete(msg.id);
      if (pending.cancelled) {
        fs.unlink(pending.partFile, () => {});
        const err = new Error('Cancelled');
        err.cancelled = true;
        pending.reject(err);
        return;
      }
      if (msg.ok) {
        pending.resolve(msg);
      } else {
        fs.unlink(pending.partFile, () => {});
        pending.reject(new Error(msg.error || 'Local speech synthesis failed'));
      }
    }
  });

  worker.on('error', (err) => {
    console.error('TTS worker error:', err);
    setEngineStatus({ state: 'error', error: err.message });
    failAllPending(err);
    ttsWorker = null;
  });

  worker.on('exit', (code) => {
    if (ttsWorker === worker) {
      ttsWorker = null;
    }
    if (code !== 0 && !isQuitting) {
      const err = new Error(`Local voice engine stopped unexpectedly (code ${code})`);
      setEngineStatus({ state: 'error', error: err.message });
      failAllPending(err);
    }
  });

  ttsWorker = worker;
  worker.postMessage({ type: 'warmup', engine: 'kokoro' });
  return worker;
}

function stopTtsWorker() {
  clearTimeout(precacheTimer);
  precacheToken++;
  if (!ttsWorker) {
    return;
  }
  const w = ttsWorker;
  ttsWorker = null;
  w.terminate().catch(() => {});
}

function cancelSynthesis() {
  let cancelledAny = false;
  for (const pending of pendingJobs.values()) {
    if (!pending.background && !pending.cancelled) {
      pending.cancelled = true;
      cancelledAny = true;
    }
  }
  return cancelledAny;
}

// Quietly caches uncached soundboard items in the background for 0ms first-hit playback.
function scheduleSoundboardPrecache(delayMs = 1800) {
  precacheToken++;
  clearTimeout(precacheTimer);
  const myToken = precacheToken;
  precacheTimer = setTimeout(() => {
    runSoundboardPrecache(myToken).catch(() => {});
  }, delayMs);
}

async function runSoundboardPrecache(token) {
  if (precacheRunning || isQuitting || !store || engineStatus.state !== 'ready') {
    return;
  }
  const voiceObj = parseVoiceRef(store.get('lastModel', DEFAULT_VOICE));
  if (voiceObj.engine !== 'sapi' && !ttsWorker) {
    return;
  }
  precacheRunning = true;
  try {
    const soundboard = store.get('soundboard', []);
    if (!Array.isArray(soundboard) || !soundboard.length) {
      return;
    }
    const blendVoiceId = voiceObj.engine === 'kokoro'
      ? resolveKokoroBlendVoice(store.get('blendVoice', ''))
      : null;
    const activeBlend = blendVoiceId && blendVoiceId !== voiceObj.voiceId ? blendVoiceId : '';
    const safeBlendRatio = activeBlend ? clampBlendRatio(store.get('blendRatio', 0.5)) : 0.5;
    const dir = cacheDir();
    fs.mkdirSync(dir, { recursive: true });

    for (const item of soundboard) {
      if (token !== precacheToken || isQuitting || (voiceObj.engine !== 'sapi' && !ttsWorker)) {
        return;
      }
      if (hasActiveUserJobs()) {
        // Yield immediately when user speaks; resume after idle.
        scheduleSoundboardPrecache(3500);
        return;
      }
      const cleanText = String((item && item.text) || '').trim();
      if (!cleanText) {
        continue;
      }
      const key = buildCacheKey(voiceObj.value, cleanText, activeBlend, safeBlendRatio);
      const finalFile = path.join(dir, `${key}.wav`);
      if (fs.existsSync(finalFile) && fs.statSync(finalFile).size > 44) {
        continue;
      }

      const partFile = path.join(dir, `${key}.${Date.now()}.part`);
      try {
        if (voiceObj.engine === 'sapi') {
          await synthesizeSapi(voiceObj.voiceId, cleanText, partFile);
        } else {
          const id = nextJobId++;
          await new Promise((resolve, reject) => {
            pendingJobs.set(id, { resolve, reject, partFile, cancelled: false, background: true });
            ttsWorker.postMessage({
              type: 'synthesize',
              id,
              engine: voiceObj.engine,
              voiceId: voiceObj.voiceId,
              blendVoiceId: activeBlend || null,
              blendRatio: safeBlendRatio,
              text: cleanText,
              outFile: partFile
            });
          });
        }
        if (fs.existsSync(partFile)) {
          fs.renameSync(partFile, finalFile);
        }
        // Small breather between background precache items so audio playback stays silky smooth.
        await new Promise(r => setTimeout(r, 250));
      } catch {
        fs.unlink(partFile, () => {});
      }
    }
    pruneCache();
  } finally {
    precacheRunning = false;
  }
}

// ---------------------------------------------------------------------------
// Persistent Settings & Automatic Legacy Migration
// ---------------------------------------------------------------------------

function migrateLegacyConfigIfNeeded() {
  if (store.get('migratedToVoiceBotV2', false)) {
    return;
  }
  try {
    const legacyDir = path.join(app.getPath('appData'), ['hellbinds', 'voice'].join('-'));
    const legacyConfigPath = path.join(legacyDir, 'config.json');
    if (fs.existsSync(legacyConfigPath)) {
      const raw = JSON.parse(fs.readFileSync(legacyConfigPath, 'utf8'));
      if (raw && typeof raw === 'object') {
        const copyKeys = [
          'theme', 'volume', 'zoomScale', 'history', 'soundboard',
          'gameMode', 'passThrough', 'stopHotkey', 'skipHotkey',
          'closeToTray', 'startMinimized', 'lastOutputAudioDevice', 'windowBounds'
        ];
        copyKeys.forEach(key => {
          if (raw[key] !== undefined) {
            store.set(key, raw[key]);
          }
        });
        if (raw.lastModel) {
          store.set('lastModel', resolveVoiceId(raw.lastModel));
        }
      }
    }
  } catch (err) {
    console.error('Legacy config migration skipped:', err.message);
  }
  store.set('migratedToVoiceBotV2', true);
}

async function initStore() {
  const { default: Store } = await import('electron-store');

  store = new Store({
    defaults: {
      theme: 'auto',
      accent: 'purple',
      volume: 100,
      lastModel: DEFAULT_VOICE,
      blendVoice: '',
      blendRatio: 0.5,
      zoomScale: 16,
      favorites: [],
      history: [],
      soundboard: [
        { label: 'Hello!', text: 'Hello everyone, welcome back!' },
        { label: 'GG', text: 'Good game, well played!' },
        { label: 'BRB', text: 'Be right back, one moment.' }
      ],
      gameMode: false,
      passThrough: true,
      alwaysOnTop: false,
      stopHotkey: DEFAULT_STOP_HOTKEY,
      skipHotkey: DEFAULT_SKIP_HOTKEY,
      closeToTray: false,
      startMinimized: false,
      lastOutputAudioDevice: 'default',
      windowBounds: { width: 1040, height: 760, x: undefined, y: undefined },
      migratedToVoiceBotV2: false
    }
  });

  migrateLegacyConfigIfNeeded();

  const currentVoice = store.get('lastModel', DEFAULT_VOICE);
  const resolved = resolveVoiceId(currentVoice);
  if (resolved !== currentVoice) {
    store.set('lastModel', resolved);
  }
  const currentBlend = store.get('blendVoice', '');
  const resolvedBlend = resolveKokoroBlendVoice(currentBlend) || '';
  if (resolvedBlend !== currentBlend) {
    store.set('blendVoice', resolvedBlend);
  }
}

// ---------------------------------------------------------------------------
// Global Keys (Normal Mode + Game Mode)
// ---------------------------------------------------------------------------

let hookLib;
let hookRunning = false;
let hookPaused = false;
let hookBindings = [];
const hookDown = new Set();
let inputInfo = { mode: 'blocking', blocked: [] };

function loadHook() {
  if (hookLib !== undefined) {
    return hookLib;
  }
  try {
    const lib = require('uiohook-napi');
    hookLib = lib && lib.uIOhook && lib.UiohookKey ? lib : null;
  } catch {
    hookLib = null;
  }
  return hookLib;
}

function readModifiers(e, lib) {
  if (typeof e.ctrlKey === 'boolean') {
    return { ctrl: e.ctrlKey, alt: !!e.altKey, shift: !!e.shiftKey, meta: !!e.metaKey };
  }
  const K = lib.UiohookKey;
  const held = (...names) => names.some(n => typeof K[n] === 'number' && hookDown.has(K[n]));
  return {
    ctrl: held('Ctrl', 'CtrlRight'),
    alt: held('Alt', 'AltRight'),
    shift: held('Shift', 'ShiftRight'),
    meta: held('Meta', 'MetaRight')
  };
}

function onHookKeyDown(e) {
  if (hookPaused || !e) {
    return;
  }
  const code = e.keycode;
  if (hookDown.has(code)) {
    return;
  }
  hookDown.add(code);
  const mods = readModifiers(e, hookLib);
  const hit = hookBindings.find(b => b.spec.keycodes.has(code)
    && b.spec.ctrl === mods.ctrl && b.spec.alt === mods.alt
    && b.spec.shift === mods.shift && b.spec.meta === mods.meta);
  if (!hit) {
    return;
  }
  if (hit.spec.typing && mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()) {
    return;
  }
  try {
    hit.run();
  } catch (err) {
    console.error('Key action failed:', err);
  }
}

function onHookKeyUp(e) {
  if (e) {
    hookDown.delete(e.keycode);
  }
}

function startHook() {
  const lib = loadHook();
  if (!lib) {
    return false;
  }
  if (hookRunning) {
    return true;
  }
  try {
    lib.uIOhook.on('keydown', onHookKeyDown);
    lib.uIOhook.on('keyup', onHookKeyUp);
    lib.uIOhook.start();
    hookRunning = true;
    return true;
  } catch (err) {
    console.error('Could not start the keyboard hook:', err);
    try {
      lib.uIOhook.removeListener('keydown', onHookKeyDown);
      lib.uIOhook.removeListener('keyup', onHookKeyUp);
    } catch { /* ignore */ }
    return false;
  }
}

function stopHook() {
  hookBindings = [];
  hookDown.clear();
  if (!hookRunning || !hookLib) {
    return;
  }
  try {
    hookLib.uIOhook.removeListener('keydown', onHookKeyDown);
    hookLib.uIOhook.removeListener('keyup', onHookKeyUp);
    hookLib.uIOhook.stop();
  } catch (err) {
    console.error('Could not stop the keyboard hook:', err);
  }
  hookRunning = false;
}

function registerAllShortcuts() {
  globalShortcut.unregisterAll();
  const failed = [];
  const blocked = [];
  const used = new Set();

  // Hotkeys are always active while the app runs; pass-through lets keys reach games too.
  const wantPassThrough = store.get('passThrough', true) !== false;
  const hookReady = wantPassThrough && startHook();
  if (!hookReady) {
    stopHook();
  }
  hookBindings = [];
  hookDown.clear();
  inputInfo = { mode: !wantPassThrough ? 'blocking' : (hookReady ? 'passthrough' : 'unavailable'), blocked };

  const bind = (accelerator, run, label) => {
    const id = accelerator.toLowerCase();
    if (used.has(id)) {
      failed.push(`${label}: ${accelerator} is already used by another button or action`);
      return;
    }
    if (hookReady) {
      const spec = parseAccelerator(accelerator, hookLib);
      if (spec) {
        used.add(id);
        hookBindings.push({ spec, run, label, accelerator });
        return;
      }
      blocked.push(label);
    }
    try {
      if (globalShortcut.register(accelerator, run)) {
        used.add(id);
      } else {
        failed.push(`${label}: ${accelerator} is taken by another app`);
      }
    } catch (err) {
      console.error(`Failed to register shortcut ${accelerator}:`, err);
      failed.push(`${label}: ${accelerator} is not a valid key`);
    }
  };

  bind(SPEAK_HOTKEY, () => sendToRenderer('trigger-speak-hotkey'), 'Speak');

  bind(store.get('stopHotkey', DEFAULT_STOP_HOTKEY) || DEFAULT_STOP_HOTKEY, () => {
    cancelSynthesis();
    sendToRenderer('trigger-stop');
  }, 'Stop');

  bind(store.get('skipHotkey', DEFAULT_SKIP_HOTKEY) || DEFAULT_SKIP_HOTKEY, () => {
    cancelSynthesis();
    sendToRenderer('trigger-skip');
  }, 'Skip');

  const soundboard = store.get('soundboard', []);
  soundboard.forEach((item, index) => {
    const custom = item.gameHotkey || null;
    const accelerator = custom || (index < 9 ? `CommandOrControl+Shift+${index + 1}` : null);
    if (!accelerator) {
      return;
    }
    bind(accelerator, () => sendToRenderer('trigger-soundboard-index', index), item.label || `Slot ${index + 1}`);
  });

  return failed;
}

// ---------------------------------------------------------------------------
// Window + System Tray
// ---------------------------------------------------------------------------

function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();
  sendToRenderer('window-focused');
}

function refreshTrayMenu() {
  if (!tray) {
    return;
  }
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `Show ${APP_TITLE}`, click: () => showWindow() },
    {
      label: 'Stop speaking',
      click: () => {
        cancelSynthesis();
        sendToRenderer('trigger-stop');
      }
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]));
}

function getIconPath() {
  const ico = path.join(__dirname, 'assets', 'app-icon.ico');
  const png = path.join(__dirname, 'assets', 'app-icon.png');
  if (process.platform === 'win32' && fs.existsSync(ico)) {
    return ico;
  }
  return fs.existsSync(png) ? png : null;
}

function createTray() {
  const iconPath = path.join(__dirname, 'assets', 'app-icon.png');
  if (!fs.existsSync(iconPath)) {
    console.error('No tray icon found (assets/app-icon.png); running without a tray icon.');
    return;
  }
  try {
    const image = nativeImage.createFromPath(iconPath).resize({ width: 32, height: 32 });
    if (image.isEmpty()) {
      return;
    }
    tray = new Tray(image);
    tray.setToolTip(APP_TITLE);
    tray.on('click', () => {
      if (mainWindow && mainWindow.isVisible() && !mainWindow.isMinimized()) {
        mainWindow.hide();
      } else {
        showWindow();
      }
    });
    refreshTrayMenu();
  } catch (err) {
    console.error('Failed to create tray icon:', err);
    tray = null;
  }
}

function createWindow() {
  Menu.setApplicationMenu(null);

  const savedBounds = store.get('windowBounds', { width: 1040, height: 760 });
  const winBounds = clampWindowBounds(savedBounds, screen.getAllDisplays(), { width: 1040, height: 760 });
  const iconPath = getIconPath();

  mainWindow = new BrowserWindow({
    ...winBounds,
    minWidth: 540,
    minHeight: 520,
    title: APP_TITLE,
    ...(iconPath ? { icon: iconPath } : {}),
    alwaysOnTop: !!store.get('alwaysOnTop', false),
    frame: true,
    show: false,
    autoHideMenuBar: true,
    transparent: false,
    backgroundColor: store.get('theme', 'auto') === 'oled' ? '#000000' : '#111114',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      backgroundThrottling: false
    }
  });

  mainWindow.loadFile('index.html');

  let revealed = false;
  const reveal = () => {
    if (revealed || !mainWindow || mainWindow.isDestroyed()) {
      return;
    }
    revealed = true;
    const startMinimized = !!store.get('startMinimized', false);
    if (startMinimized && tray) {
      return;
    }
    mainWindow.show();
    if (startMinimized) {
      mainWindow.minimize();
    } else {
      sendToRenderer('window-focused');
    }
  };
  mainWindow.once('ready-to-show', reveal);
  setTimeout(reveal, 4000);

  mainWindow.on('show', () => sendToRenderer('window-focused'));

  mainWindow.on('close', (event) => {
    if (!mainWindow.isMinimized()) {
      store.set('windowBounds', mainWindow.getBounds());
    }
    if (!isQuitting && tray && store.get('closeToTray', false)) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on('session-end', () => {
    isQuitting = true;
  });

  registerAllShortcuts();
}

// ---------------------------------------------------------------------------
// App Lifecycle
// ---------------------------------------------------------------------------

app.setName(APP_TITLE);

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());

  app.whenReady().then(async () => {
    await initStore();
    const initialVoice = parseVoiceRef(store.get('lastModel', DEFAULT_VOICE));
    listSapiVoices().catch(() => {});
    if (initialVoice.engine === 'sapi') {
      setEngineStatus({ engine: 'sapi', state: 'ready', loadMs: 0, error: null });
    } else {
      startTtsWorker(initialVoice.engine);
    }
    createTray();
    createWindow();
  });
}

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  stopHook();
  stopTtsWorker();
  stopSapiHost();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// ---------------------------------------------------------------------------
// Audio Cache & Synthesis IPC
// ---------------------------------------------------------------------------

ipcMain.handle('synthesize-tts', async (_event, text, options = {}) => {
  const cleanText = String(text || '').trim();
  if (!cleanText) {
    throw new Error('Nothing to speak');
  }

  const voiceObj = parseVoiceRef(options.voice);
  const blendVoiceId = voiceObj.engine === 'kokoro'
    ? resolveKokoroBlendVoice(options.blendVoice)
    : null;
  const activeBlend = blendVoiceId && blendVoiceId !== voiceObj.voiceId ? blendVoiceId : '';
  const safeBlendRatio = activeBlend ? clampBlendRatio(options.blendRatio) : 0.5;
  const shouldSaveHistory = options.saveHistory !== false;

  if (shouldSaveHistory) {
    const history = pushHistory(store.get('history', []), cleanText, 50);
    store.set('history', history);
  }
  store.set('lastModel', voiceObj.value);

  const key = buildCacheKey(voiceObj.value, cleanText, activeBlend, safeBlendRatio);
  const dir = cacheDir();
  const finalFile = path.join(dir, `${key}.wav`);

  try {
    const stats = fs.statSync(finalFile);
    if (stats.size > 44) {
      const now = new Date();
      fs.utimesSync(finalFile, now, now);
      return {
        url: pathToFileURL(finalFile).href,
        cached: true,
        engine: voiceObj.engine,
        ms: 0
      };
    }
  } catch {
    // not cached yet
  }

  fs.mkdirSync(dir, { recursive: true });
  const partFile = path.join(dir, `${key}.${Date.now()}.part`);

  if (voiceObj.engine === 'sapi') {
    const res = await synthesizeSapi(voiceObj.voiceId, cleanText, partFile);
    fs.renameSync(partFile, finalFile);
    pruneCache();
    return {
      url: pathToFileURL(finalFile).href,
      cached: false,
      engine: 'sapi',
      sampleRate: res.sampleRate,
      ms: res.ms || 0
    };
  }

  const id = nextJobId++;

  const result = await new Promise((resolve, reject) => {
    pendingJobs.set(id, { resolve, reject, partFile, cancelled: false, background: false });
    startTtsWorker(voiceObj.engine).postMessage({
      type: 'synthesize',
      id,
      engine: voiceObj.engine,
      voiceId: voiceObj.voiceId,
      blendVoiceId: activeBlend || null,
      blendRatio: safeBlendRatio,
      text: cleanText,
      outFile: partFile
    });
  });

  fs.renameSync(partFile, finalFile);
  pruneCache();
  return {
    url: pathToFileURL(finalFile).href,
    cached: false,
    engine: voiceObj.engine,
    sampleRate: result.sampleRate,
    ms: result.ms || 0
  };
});

ipcMain.handle('get-voices', async () => {
  const sapiVoices = await listSapiVoices();
  return [...sapiVoices, ...getAllVoices()];
});

ipcMain.handle('refresh-voices', async () => {
  const sapiVoices = await listSapiVoices(true);
  return [...sapiVoices, ...getAllVoices()];
});

ipcMain.handle('open-external', async (_event, url) => {
  if (typeof url === 'string' && /^https:\/\//i.test(url)) {
    await shell.openExternal(url);
    return true;
  }
  return false;
});

ipcMain.handle('get-engine-status', async () => engineStatus);

ipcMain.handle('cancel-speak', async () => cancelSynthesis());

ipcMain.handle('clear-cache', async () => {
  let count = 0;
  let bytes = 0;
  try {
    const dir = cacheDir();
    fs.readdirSync(dir).forEach(name => {
      const full = path.join(dir, name);
      try {
        bytes += fs.statSync(full).size;
        fs.unlinkSync(full);
        count++;
      } catch {
        // skip locked files
      }
    });
  } catch {
    // no cache folder yet
  }
  return { count, bytes };
});

// ---------------------------------------------------------------------------
// Settings IPC
// ---------------------------------------------------------------------------

ipcMain.handle('get-settings', async () => {
  return {
    appName: APP_TITLE,
    theme: store.get('theme', 'auto'),
    accent: store.get('accent', 'purple'),
    volume: store.get('volume', 100),
    lastModel: resolveVoiceId(store.get('lastModel', DEFAULT_VOICE)),
    blendVoice: resolveKokoroBlendVoice(store.get('blendVoice', '')) || '',
    blendRatio: clampBlendRatio(store.get('blendRatio', 0.5)),
    zoomScale: store.get('zoomScale', 16),
    favorites: store.get('favorites', []),
    history: store.get('history', []),
    soundboard: store.get('soundboard', []),
    alwaysOnTop: !!store.get('alwaysOnTop', false),
    passThrough: store.get('passThrough', true) !== false,
    passThroughAvailable: !!loadHook(),
    input: inputInfo,
    stopHotkey: store.get('stopHotkey', DEFAULT_STOP_HOTKEY),
    skipHotkey: store.get('skipHotkey', DEFAULT_SKIP_HOTKEY),
    closeToTray: store.get('closeToTray', false),
    startMinimized: store.get('startMinimized', false),
    trayAvailable: !!tray,
    lastOutputAudioDevice: store.get('lastOutputAudioDevice', 'default')
  };
});

ipcMain.handle('save-settings', async (_event, settings) => {
  let shouldPrecache = false;
  if (settings.volume !== undefined) {
    store.set('volume', Math.min(100, Math.max(0, Number(settings.volume) || 0)));
  }
  if (settings.theme !== undefined) {
    store.set('theme', ['auto', 'light', 'dark', 'oled'].includes(settings.theme) ? settings.theme : 'auto');
  }
  if (settings.accent !== undefined) {
    store.set('accent', ['violet', 'blue', 'emerald', 'rose', 'mono'].includes(settings.accent) ? settings.accent : 'violet');
  }
  if (settings.zoomScale !== undefined) {
    store.set('zoomScale', settings.zoomScale);
  }
  if (settings.favorites !== undefined) {
    store.set('favorites', settings.favorites);
  }
  if (settings.lastModel !== undefined) {
    const resolved = resolveVoiceId(settings.lastModel);
    store.set('lastModel', resolved);
    const v = parseVoiceRef(resolved);
    if (v.engine === 'sapi') {
      setEngineStatus({ engine: 'sapi', state: 'ready', loadMs: 0, error: null });
    } else {
      startTtsWorker(v.engine).postMessage({ type: 'warmup', engine: v.engine });
    }
    shouldPrecache = true;
  }
  if (settings.blendVoice !== undefined) {
    store.set('blendVoice', resolveKokoroBlendVoice(settings.blendVoice) || '');
    shouldPrecache = true;
  }
  if (settings.blendRatio !== undefined) {
    store.set('blendRatio', clampBlendRatio(settings.blendRatio));
    shouldPrecache = true;
  }
  if (settings.alwaysOnTop !== undefined) {
    const onTop = !!settings.alwaysOnTop;
    store.set('alwaysOnTop', onTop);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setAlwaysOnTop(onTop);
    }
  }
  if (settings.closeToTray !== undefined) {
    store.set('closeToTray', !!settings.closeToTray);
  }
  if (settings.startMinimized !== undefined) {
    store.set('startMinimized', !!settings.startMinimized);
  }
  if (settings.history !== undefined) {
    store.set('history', Array.isArray(settings.history) ? settings.history.slice(0, 50) : []);
  }
  let failed = [];
  if (settings.soundboard !== undefined) {
    store.set('soundboard', settings.soundboard);
    shouldPrecache = true;
  }
  if (settings.passThrough !== undefined) {
    store.set('passThrough', !!settings.passThrough);
  }
  if (settings.stopHotkey !== undefined) {
    store.set('stopHotkey', settings.stopHotkey || DEFAULT_STOP_HOTKEY);
  }
  if (settings.skipHotkey !== undefined) {
    store.set('skipHotkey', settings.skipHotkey || DEFAULT_SKIP_HOTKEY);
  }
  if (settings.soundboard !== undefined || settings.passThrough !== undefined
    || settings.stopHotkey !== undefined || settings.skipHotkey !== undefined) {
    failed = registerAllShortcuts();
  }
  if (settings.shortcutsPaused !== undefined) {
    hookPaused = !!settings.shortcutsPaused;
    if (settings.shortcutsPaused) {
      globalShortcut.unregisterAll();
    } else {
      failed = registerAllShortcuts();
    }
  }
  if (settings.lastOutputAudioDevice !== undefined) {
    store.set('lastOutputAudioDevice', settings.lastOutputAudioDevice);
  }
  if (shouldPrecache) {
    scheduleSoundboardPrecache(1500);
  }
  return { ok: true, failed, input: inputInfo };
});

// ---------------------------------------------------------------------------
// Soundboard Import / Export
// ---------------------------------------------------------------------------

ipcMain.handle('export-soundboard', async () => {
  const res = await dialog.showSaveDialog(mainWindow, {
    title: 'Export soundboard',
    defaultPath: 'voice-bot-soundboard.json',
    filters: [{ name: 'JSON', extensions: ['json'] }]
  });
  if (res.canceled || !res.filePath) {
    return { canceled: true };
  }
  const soundboard = store.get('soundboard', []);
  try {
    fs.writeFileSync(res.filePath, JSON.stringify({ app: 'voice-bot', version: 2, soundboard }, null, 2));
  } catch (err) {
    return { error: `Could not write the file: ${err.message}` };
  }
  return { ok: true, count: soundboard.length };
});

ipcMain.handle('import-soundboard', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Import soundboard',
    properties: ['openFile'],
    filters: [{ name: 'JSON', extensions: ['json'] }]
  });
  if (res.canceled || !res.filePaths || !res.filePaths[0]) {
    return { canceled: true };
  }

  let incoming;
  try {
    incoming = sanitizeSoundboard(JSON.parse(fs.readFileSync(res.filePaths[0], 'utf8')));
  } catch (err) {
    return { error: `That is not a valid soundboard file (${err.message}).` };
  }
  if (!incoming.length) {
    return { error: 'No soundboard buttons found in that file.' };
  }

  const choice = await dialog.showMessageBox(mainWindow, {
    type: 'question',
    title: 'Import soundboard',
    message: `Import ${incoming.length} soundboard button${incoming.length === 1 ? '' : 's'}?`,
    buttons: ['Add to current', 'Replace current', 'Cancel'],
    defaultId: 0,
    cancelId: 2
  });
  if (choice.response === 2) {
    return { canceled: true };
  }

  const merged = choice.response === 1 ? incoming : [...store.get('soundboard', []), ...incoming];
  store.set('soundboard', merged);
  const failed = registerAllShortcuts();
  scheduleSoundboardPrecache(1200);
  return { ok: true, soundboard: merged, failed, input: inputInfo, added: incoming.length };
});
