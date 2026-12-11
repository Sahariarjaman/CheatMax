const fs = require('fs');
const http = require('http');
const path = require('path');
const {
  app,
  BrowserWindow,
  desktopCapturer,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  session,
  Tray,
} = require('electron');
const { loadSettings, saveSettings } = require('./settings');
const { formatChromeWindowLabel, ChromeAudioCapturer } = require('./chrome-audio');
const {
  streamOpenRouterResponse,
  transcribeOpenRouterAudio,
  fetchOpenRouterKeyInfo,
} = require('./openrouter');

const isSmokeTest = process.argv.includes('--smoke-test');

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
});

let staticServer = null;
let serverBaseUrl = '';
let mainWindow = null;
let tray = null;
let settings = null;
let settingsPath = '';
let effectiveHotkey = 'Alt+Space';
let effectiveMicHotkey = 'Ctrl+Shift+M';
let effectiveClickThroughHotkey = 'Ctrl+Shift+T';
let isClickThrough = false;
let activeAbortController = null;
const chromeAudio = new ChromeAudioCapturer();

/**
 * Create a clean 32x32 BGRA icon bitmap in memory so no external icon file is required.
 */
function createTrayIcon() {
  const size = 32;
  const buf = Buffer.alloc(size * size * 4);
  const cx = 15.5;
  const cy = 15.5;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);

      if (dist <= 13) {
        const inner = dist <= 5.5;
        const ring = dist >= 9.5 && dist <= 12.2;
        if (inner) {
          buf[idx] = 255;
          buf[idx + 1] = 230;
          buf[idx + 2] = 110;
          buf[idx + 3] = 255;
        } else if (ring) {
          buf[idx] = 246;
          buf[idx + 1] = 178;
          buf[idx + 2] = 92;
          buf[idx + 3] = 255;
        } else {
          buf[idx] = 48;
          buf[idx + 1] = 26;
          buf[idx + 2] = 22;
          buf[idx + 3] = 235;
        }
      }
    }
  }

  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

function getEffectiveOpenRouterKey() {
  return (settings?.openrouterApiKey || process.env.OPENROUTER_API_KEY || '').trim();
}

function buildSettingsPayload() {
  return {
    ...settings,
    effectiveHotkey,
    effectiveMicHotkey,
    effectiveClickThroughHotkey,
    isClickThrough,
    hasEnvOpenRouterKey: Boolean((process.env.OPENROUTER_API_KEY || '').trim()),
  };
}

function applyWindowSettings() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  mainWindow.setContentProtection(Boolean(settings.hideFromCapture));
  mainWindow.setOpacity(settings.opacity);
  mainWindow.setAlwaysOnTop(Boolean(settings.alwaysOnTop), 'screen-saver');
  mainWindow.setSkipTaskbar(Boolean(settings.skipTaskbar));
}

function setClickThroughState(enabled) {
  isClickThrough = Boolean(enabled);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setIgnoreMouseEvents(isClickThrough, { forward: true });
    // Re-apply display affinity & always-on-top after extended window style updates on Windows
    applyWindowSettings();
    mainWindow.webContents.send('window:click-through-changed', isClickThrough);
  }
  refreshTrayMenu();
}

function showHud() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  if (!mainWindow.isVisible()) {
    mainWindow.show();
  }
  if (!isClickThrough) {
    mainWindow.focus();
  }
  mainWindow.webContents.send('hud:shown');
}

function toggleHud() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  if (mainWindow.isVisible()) {
    mainWindow.hide();
  } else {
    showHud();
  }
}

function triggerGlobalMicToggle() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  if (!mainWindow.isVisible()) {
    mainWindow.showInactive();
  }
  mainWindow.webContents.send('mic:toggle-global');
}

function tryRegisterFirst(candidates, handler) {
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      if (globalShortcut.register(candidate, handler)) {
        return candidate;
      }
    } catch {
      // Try fallback shortcut
    }
  }
  return 'Unavailable';
}

function registerHudShortcuts() {
  globalShortcut.unregisterAll();

  const hudCandidates = [settings.hotkey, 'Alt+Space', 'Ctrl+Shift+Space', 'Alt+Shift+Space']
    .filter((item, index, arr) => item && arr.indexOf(item) === index);
  effectiveHotkey = tryRegisterFirst(hudCandidates, toggleHud);

  const micCandidates = [settings.globalMicHotkey, 'Ctrl+Shift+M', 'Alt+Shift+M']
    .filter((item, index, arr) => item && item !== effectiveHotkey && arr.indexOf(item) === index);
  effectiveMicHotkey = tryRegisterFirst(micCandidates, triggerGlobalMicToggle);

  const clickCandidates = [settings.clickThroughHotkey, 'Ctrl+Shift+T', 'Alt+Shift+T']
    .filter((item, index, arr) =>
      item && item !== effectiveHotkey && item !== effectiveMicHotkey && arr.indexOf(item) === index);
  effectiveClickThroughHotkey = tryRegisterFirst(clickCandidates, () => {
    setClickThroughState(!isClickThrough);
  });

  return {
    effectiveHotkey,
    effectiveMicHotkey,
    effectiveClickThroughHotkey,
  };
}

function refreshTrayMenu() {
  if (!tray) {
    return;
  }
  const menu = Menu.buildFromTemplate([
    {
      label: `Toggle HUD (${effectiveHotkey})`,
      click: toggleHud,
    },
    {
      label: `Push-to-Talk Mic (${effectiveMicHotkey})`,
      click: triggerGlobalMicToggle,
    },
    {
      label: `Click-Through Mode (${effectiveClickThroughHotkey})`,
      type: 'checkbox',
      checked: isClickThrough,
      click: (item) => setClickThroughState(item.checked),
    },
    {
      label: 'Hide from Screen Share',
      type: 'checkbox',
      checked: Boolean(settings.hideFromCapture),
      click: (item) => {
        settings = saveSettings(settingsPath, {
          ...settings,
          hideFromCapture: item.checked,
        });
        applyWindowSettings();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('settings:updated', buildSettingsPayload());
        }
      },
    },
    { type: 'separator' },
    {
      label: 'Quit CheatMax',
      click: () => {
        app.isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function startStaticServer() {
  const appRoot = path.resolve(__dirname, '..', '..');
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        const relPath = decodeURIComponent(reqUrl.pathname).replace(/^\/+/, '');
        const resolved = path.resolve(appRoot, relPath);
        if (!resolved.startsWith(appRoot + path.sep) && resolved !== appRoot) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        fs.readFile(resolved, (err, data) => {
          if (err) {
            res.writeHead(404);
            res.end('Not Found');
            return;
          }
          const ext = path.extname(resolved).toLowerCase();
          res.writeHead(200, {
            'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
            'Cache-Control': 'no-store',
          });
          res.end(data);
        });
      } catch {
        res.writeHead(400);
        res.end('Bad Request');
      }
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      staticServer = server;
      serverBaseUrl = `http://127.0.0.1:${addr.port}`;
      resolve(serverBaseUrl);
    });
  });
}

function createWindow() {
  const display = screen.getPrimaryDisplay();
  const { width: workWidth, x: workX, y: workY } = display.workArea;
  const winWidth = 440;
  const winHeight = 580;

  mainWindow = new BrowserWindow({
    width: winWidth,
    height: winHeight,
    minWidth: 360,
    minHeight: 380,
    x: workX + Math.max(20, workWidth - winWidth - 24),
    y: workY + 24,
    ...(settings.skipTaskbar ? { type: 'toolbar' } : {}),
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: true,
    show: !isSmokeTest,
    alwaysOnTop: settings.alwaysOnTop,
    skipTaskbar: settings.skipTaskbar,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  applyWindowSettings();
  mainWindow.on('show', applyWindowSettings);
  mainWindow.on('restore', applyWindowSettings);
  mainWindow.loadURL(`${serverBaseUrl}/src/renderer/index.html`);

  mainWindow.on('close', (event) => {
    if (!app.isQuitting && !isSmokeTest) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
}

function setupIpc() {
  ipcMain.handle('settings:get', () => buildSettingsPayload());

  ipcMain.handle('settings:save', (_event, nextSettings) => {
    const hotkeyChanged = nextSettings?.hotkey !== settings.hotkey
      || nextSettings?.globalMicHotkey !== settings.globalMicHotkey
      || nextSettings?.clickThroughHotkey !== settings.clickThroughHotkey;

    settings = saveSettings(settingsPath, nextSettings);
    applyWindowSettings();
    if (hotkeyChanged || effectiveHotkey === 'Unavailable') {
      registerHudShortcuts();
    }
    refreshTrayMenu();
    return buildSettingsPayload();
  });

  ipcMain.handle('openrouter:key-info', async () => {
    try {
      const data = await fetchOpenRouterKeyInfo({ apiKey: getEffectiveOpenRouterKey() });
      return { ok: true, data };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : 'Unable to check key' };
    }
  });

  ipcMain.on('window:hide', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.hide();
    }
  });

  ipcMain.on('window:click-through', (_event, enabled) => {
    setClickThroughState(Boolean(enabled));
  });

  ipcMain.on('window:hover-interactive', (_event, interactive) => {
    if (!mainWindow || mainWindow.isDestroyed() || !isClickThrough) {
      return;
    }
    if (interactive) {
      mainWindow.setIgnoreMouseEvents(false);
    } else {
      mainWindow.setIgnoreMouseEvents(true, { forward: true });
    }
  });

  ipcMain.on('assistant:cancel', () => {
    if (activeAbortController) {
      activeAbortController.abort();
      activeAbortController = null;
    }
  });

  ipcMain.handle('assistant:ask', async (event, payload) => {
    const { requestId, prompt, vibe, field, history } = payload || {};
    if (activeAbortController) {
      activeAbortController.abort();
    }
    activeAbortController = new AbortController();
    const currentController = activeAbortController;

    const onChunk = (delta) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('assistant:chunk', { requestId, delta });
      }
    };

    try {
      const result = await streamOpenRouterResponse({
        apiKey: getEffectiveOpenRouterKey(),
        model: settings.openrouterModel,
        fallbackModels: settings.openrouterFallbackModels,
        prompt,
        vibe: vibe || settings.vibe,
        field: field || settings.field,
        history: Array.isArray(history) ? history : [],
        signal: currentController.signal,
        onChunk,
      });
      if (!event.sender.isDestroyed()) {
        event.sender.send('assistant:done', {
          requestId,
          text: result.text,
          model: result.model || null,
        });
      }
      return {
        ok: true,
        text: result.text,
        model: result.model || null,
      };
    } catch (err) {
      if (err && err.name === 'AbortError') {
        return { ok: false, aborted: true };
      }
      const message = err instanceof Error ? err.message : 'Request failed';
      if (!event.sender.isDestroyed()) {
        event.sender.send('assistant:error', { requestId, message });
      }
      return { ok: false, message };
    } finally {
      if (activeAbortController === currentController) {
        activeAbortController = null;
      }
    }
  });

  ipcMain.handle('assistant:ask-audio', async (event, payload) => {
    const {
      requestId,
      audioBase64,
      audioFormat,
      vibe,
      field,
      history,
    } = payload || {};
    if (activeAbortController) {
      activeAbortController.abort();
    }
    activeAbortController = new AbortController();
    const currentController = activeAbortController;

    const onChunk = (delta) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('assistant:chunk', { requestId, delta });
      }
    };

    try {
      const openrouterKey = getEffectiveOpenRouterKey();
      const transcript = await transcribeOpenRouterAudio({
        apiKey: openrouterKey,
        sttModel: settings.openrouterSttModel,
        audioBase64,
        format: audioFormat || 'wav',
        signal: currentController.signal,
      });
      if (!transcript) {
        throw new Error('Could not hear clear speech in the mic clip.');
      }
      const result = await streamOpenRouterResponse({
        apiKey: openrouterKey,
        model: settings.openrouterModel,
        fallbackModels: settings.openrouterFallbackModels,
        prompt: transcript,
        vibe: vibe || settings.vibe,
        field: field || settings.field,
        history: Array.isArray(history) ? history : [],
        signal: currentController.signal,
        onChunk,
      });
      if (!event.sender.isDestroyed()) {
        event.sender.send('assistant:done', {
          requestId,
          text: result.text,
          model: result.model || null,
        });
      }
      return {
        ok: true,
        text: result.text,
        model: result.model || null,
      };
    } catch (err) {
      if (err && err.name === 'AbortError') {
        return { ok: false, aborted: true };
      }
      const message = err instanceof Error ? err.message : 'Audio request failed';
      if (!event.sender.isDestroyed()) {
        event.sender.send('assistant:error', { requestId, message });
      }
      return { ok: false, message };
    } finally {
      if (activeAbortController === currentController) {
        activeAbortController = null;
      }
    }
  });

  ipcMain.handle('assistant:transcribe', async (_event, payload) => {
    const { audioBase64, audioFormat } = payload || {};
    try {
      const text = await transcribeOpenRouterAudio({
        apiKey: getEffectiveOpenRouterKey(),
        sttModel: settings.openrouterSttModel,
        audioBase64,
        format: audioFormat || 'wav',
      });
      return { ok: true, text };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Transcription failed';
      return { ok: false, message };
    }
  });

  ipcMain.handle('chrome-audio:start', async (event) => {
    try {
      const info = await chromeAudio.start({
        mode: settings.audioSource || 'chrome',
        onSamples: (float32Samples) => {
          if (!event.sender.isDestroyed()) {
            event.sender.send('chrome-audio:samples', float32Samples);
          }
        },
        onError: (message) => {
          if (!event.sender.isDestroyed()) {
            event.sender.send('chrome-audio:error', message);
          }
        },
      });
      let sourceLabel = info.mode === 'chrome' ? 'Chrome browser' : 'All system audio';
      if (info.mode === 'chrome') {
        try {
          const sources = await desktopCapturer.getSources({ types: ['window'] });
          sourceLabel = formatChromeWindowLabel(sources);
        } catch {
          // Keep default Chrome label
        }
      }
      return { ok: true, mode: info.mode, pids: info.pids, label: sourceLabel };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to start Chrome audio capture',
      };
    }
  });

  ipcMain.handle('chrome-audio:stop', () => {
    chromeAudio.stop();
    return { ok: true };
  });
}

function configureMediaPermissions() {
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === 'media' || permission === 'display-capture');
  });

  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const windowSources = await desktopCapturer.getSources({ types: ['window'] });
      const chromeSource = windowSources.find((src) => /google chrome| - chrome$/i.test(src.name));
      if (chromeSource) {
        callback({ video: chromeSource, audio: 'loopback' });
        return;
      }
      const screenSources = await desktopCapturer.getSources({ types: ['screen'] });
      if (screenSources.length > 0) {
        callback({ video: screenSources[0], audio: 'loopback' });
      } else {
        callback({});
      }
    } catch {
      callback({});
    }
  });
}

app.whenReady().then(async () => {
  settingsPath = path.join(app.getPath('userData'), 'settings.json');
  settings = loadSettings(settingsPath);

  await startStaticServer();
  configureMediaPermissions();
  setupIpc();
  createWindow();

  if (isSmokeTest) {
    const rendererErrors = [];
    mainWindow.webContents.on('console-message', (details) => {
      if (details && details.level >= 2) {
        rendererErrors.push(`[L${details.level}] ${details.message} (${details.sourceId}:${details.lineNumber})`);
      }
    });
    mainWindow.webContents.once('did-finish-load', async () => {
      try {
        applyWindowSettings();
        const shortcuts = registerHudShortcuts();
        const runtimeCheck = await mainWindow.webContents.executeJavaScript(`
          (async () => {
            if (!window.copilotAPI || !window.ort || !window.vad || !window.vad.FrameProcessor || !window.vad.Message || !window.TurnBuffer) {
              return { ok: false, reason: 'missing globals' };
            }
            const origin = window.location.origin;
            window.ort.env.wasm.wasmPaths = origin + '/node_modules/onnxruntime-web/dist/';
            window.ort.env.wasm.numThreads = 1;
            const res = await fetch(origin + '/node_modules/@ricky0123/vad-web/dist/silero_vad_v5.onnx');
            if (!res.ok) {
              return { ok: false, reason: 'onnx fetch ' + res.status };
            }
            const buf = await res.arrayBuffer();
            const session = await window.ort.InferenceSession.create(buf);
            await session.release();
            const workerOk = await new Promise((resolve) => {
              const w = new Worker('./stt-worker.js', { type: 'module' });
              const timer = setTimeout(() => { w.terminate(); resolve('worker timeout'); }, 5000);
              w.onmessage = (ev) => {
                if (ev.data?.type === 'pong') {
                  clearTimeout(timer);
                  w.terminate();
                  resolve(ev.data.ok ? true : ev.data.message);
                }
              };
              w.onerror = (e) => {
                clearTimeout(timer);
                w.terminate();
                resolve('worker error: ' + JSON.stringify({ msg: e.message, file: e.filename, line: e.lineno, col: e.colno }));
              };
              w.postMessage({ type: 'ping' });
            });
            if (workerOk !== true) {
              return { ok: false, reason: String(workerOk) };
            }
            return { ok: true, hasCaches: Boolean(window.caches) };
          })()
        `);
        if (!runtimeCheck?.ok || rendererErrors.length > 0) {
          throw new Error(`Runtime check failed: ${JSON.stringify(runtimeCheck)} errors=${JSON.stringify(rendererErrors)}`);
        }
        let chromeCaptureMode = 'skipped';
        try {
          const cap = await chromeAudio.start({ mode: 'chrome', onSamples: () => {} });
          chromeAudio.stop();
          chromeCaptureMode = `chrome(${cap.pids.join(',')})`;
        } catch {
          const cap = await chromeAudio.start({ mode: 'system', onSamples: () => {} });
          chromeAudio.stop();
          chromeCaptureMode = `system(${cap.mode})`;
        }
        console.log(
          `SMOKE_TEST_OK hotkey=${shortcuts.effectiveHotkey} mic=${shortcuts.effectiveMicHotkey} clickThrough=${shortcuts.effectiveClickThroughHotkey} chromeAudio=${chromeCaptureMode} contentProtection=${settings.hideFromCapture} caches=${runtimeCheck.hasCaches} settingsPath=${settingsPath} hasKey=${Boolean(getEffectiveOpenRouterKey())}`
        );
        app.isQuitting = true;
        app.quit();
      } catch (err) {
        console.error('SMOKE_TEST_FAILED', err);
        app.exit(1);
      }
    });
    return;
  }

  registerHudShortcuts();
  tray = new Tray(createTrayIcon());
  tray.setToolTip('CheatMax — Conversation Assistant');
  tray.on('click', toggleHud);
  refreshTrayMenu();
});

app.on('will-quit', () => {
  chromeAudio.stop();
  globalShortcut.unregisterAll();
  if (staticServer) {
    staticServer.close();
    staticServer = null;
  }
});

app.on('window-all-closed', () => {
  if (isSmokeTest) {
    app.quit();
  }
});
