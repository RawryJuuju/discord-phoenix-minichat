'use strict';

// MiniChat Helper: Electron main process.
// Owns one always-on-top BrowserWindow per popped-out channel and a tiny
// loopback HTTP bridge that the Sunbird plugin talks to. The renderer is
// sandboxed from Node and only receives data through the preload IPC API.

const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, shell } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const VERSION = '2.5.0';
const HOST = '127.0.0.1';
const PORT = Number(process.env.MINICHAT_HELPER_PORT || 37821);
const TOKEN = process.env.MINICHAT_HELPER_TOKEN || 'mc2_local_7f3a9d5e4b1c8a62';
const MAX_BODY = 4 * 1024 * 1024;
const DEBUG = process.env.MINICHAT_HELPER_DEBUG === '1';

app.setName('MiniChatHelper');
const dataDir = process.env.MINICHAT_HELPER_DATA || path.join(app.getPath('appData'), 'MiniChatHelper');
const logPath = path.join(dataDir, 'helper.log');
const boundsPath = path.join(dataDir, 'windows.json');
const prefsPath = path.join(dataDir, 'preferences.json');
// Display-only zoom. The OS window bounds never change; Electron scales the
// web contents (CSS viewport, message text, controls) inside the same window.
const ZOOM_STEPS = [0.8, 0.9, 1.0, 1.1, 1.25, 1.5];
const DEFAULT_ZOOM_INDEX = 2;
fs.mkdirSync(dataDir, { recursive: true });

function log(...parts) {
  try {
    const line = new Date().toISOString() + ' ' + parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ');
    fs.appendFileSync(logPath, line + '\n');
    if (process.env.MINICHAT_HELPER_STDIO === '1') console.log(line);
  } catch (_) {}
}

/** @type {Map<string, Electron.BrowserWindow>} */
const windows = new Map();
/** @type {Map<string, object>} */
const states = new Map();
/** @type {Map<number, string>} */
const windowOwners = new Map();
/** Channels whose window is being closed by the plugin, not by the user. */
const closingByPlugin = new Set();
/** @type {Array<object>} */
const queue = [];
let alwaysOnTop = true;
let shuttingDown = false;
let lastPollAt = Date.now();
let server = null;
let tray = null;
let trayIcon = null;
let boundsCache = {};
let zoomIndex = DEFAULT_ZOOM_INDEX;

function loadPreferences() {
  try {
    const parsed = JSON.parse(fs.readFileSync(prefsPath, 'utf8'));
    if (parsed && Number.isInteger(parsed.zoomIndex) && parsed.zoomIndex >= 0 && parsed.zoomIndex < ZOOM_STEPS.length) {
      zoomIndex = parsed.zoomIndex;
    }
  } catch (_) {
    zoomIndex = DEFAULT_ZOOM_INDEX;
  }
}

function savePreferences() {
  try {
    fs.writeFileSync(prefsPath, JSON.stringify({ zoomIndex }, null, 2));
  } catch (err) {
    log('preferences save failed', String(err));
  }
}

function zoomFactor() {
  return ZOOM_STEPS[zoomIndex];
}

function zoomInfo() {
  return {
    index: zoomIndex,
    factor: zoomFactor(),
    percent: Math.round(zoomFactor() * 100),
    min: 0,
    max: ZOOM_STEPS.length - 1,
  };
}

function applyZoom(win) {
  if (!win || win.isDestroyed()) return;
  try {
    win.webContents.setZoomFactor(zoomFactor());
  } catch (err) {
    log('setZoomFactor failed', String(err));
  }
}

function broadcastZoom() {
  const info = zoomInfo();
  for (const win of windows.values()) {
    if (win.isDestroyed()) continue;
    try { win.webContents.send('zoom-changed', info); } catch (_) {}
  }
}

function setZoomIndex(next) {
  const clamped = Math.max(0, Math.min(ZOOM_STEPS.length - 1, Number(next)));
  if (!Number.isFinite(clamped) || clamped === zoomIndex) return zoomInfo();
  zoomIndex = clamped;
  savePreferences();
  for (const win of windows.values()) applyZoom(win);
  broadcastZoom();
  log('display zoom changed', zoomInfo().percent + '%', 'window bounds untouched');
  return zoomInfo();
}

function loadBounds() {
  try {
    const parsed = JSON.parse(fs.readFileSync(boundsPath, 'utf8'));
    if (parsed && typeof parsed === 'object') boundsCache = parsed;
  } catch (_) {
    boundsCache = {};
  }
}

let saveBoundsTimer = null;
function saveBounds() {
  if (saveBoundsTimer) clearTimeout(saveBoundsTimer);
  saveBoundsTimer = setTimeout(() => {
    saveBoundsTimer = null;
    try {
      fs.writeFileSync(boundsPath, JSON.stringify(boundsCache, null, 2));
    } catch (err) {
      log('bounds save failed', String(err));
    }
  }, 250);
}

function validChannelId(value) {
  return typeof value === 'string' && /^\d{5,25}$/.test(value);
}

function isOnSomeDisplay(b) {
  if (!b || !Number.isFinite(b.x) || !Number.isFinite(b.y)) return false;
  return screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    const visibleX = Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x);
    const visibleY = Math.min(b.y + b.height, a.y + a.height) - Math.max(b.y, a.y);
    return visibleX >= 120 && visibleY >= 80;
  });
}

function boundsFor(channelId) {
  const saved = boundsCache[channelId];
  if (
    saved &&
    Number.isFinite(saved.width) &&
    Number.isFinite(saved.height) &&
    Number.isFinite(saved.x) &&
    Number.isFinite(saved.y) &&
    isOnSomeDisplay(saved)
  ) {
    return {
      x: Math.round(saved.x),
      y: Math.round(saved.y),
      width: Math.max(320, Math.round(saved.width)),
      height: Math.max(260, Math.round(saved.height)),
    };
  }
  const area = screen.getPrimaryDisplay().workArea;
  const width = 500;
  const height = 450;
  const cascade = Math.min(windows.size, 6) * 28;
  return {
    x: Math.max(area.x, area.x + area.width - width - 24 - cascade),
    // Start below Discord's channel toolbar so the MiniChat header button stays
    // clickable for popping out more channels while the first window is on top.
    y: Math.min(area.y + area.height - height, area.y + 78 + cascade),
    width,
    height,
  };
}

function rememberBounds(channelId, win) {
  try {
    if (win.isDestroyed() || win.isMinimized()) return;
    const b = win.getBounds();
    boundsCache[channelId] = { x: b.x, y: b.y, width: b.width, height: b.height };
    saveBounds();
  } catch (_) {}
}

function enforceAlwaysOnTop(win) {
  if (!win || win.isDestroyed()) return;
  try {
    // Electron on Windows can drop TOPMOST when a window is first shown, and
    // the default level fails for a second pop-out while another one is
    // already topmost. "screen-saver" reliably sets WS_EX_TOPMOST for every
    // pop-out. Do not call moveTop(): its HWND_TOP reposition can clear the
    // topmost style again.
    if (alwaysOnTop) win.setAlwaysOnTop(true, 'screen-saver');
    else win.setAlwaysOnTop(false);
  } catch (err) {
    log('setAlwaysOnTop failed', String(err));
  }
}

function applyWindowOptions(win, state) {
  if (!win || win.isDestroyed()) return;
  if (state && typeof state.alwaysOnTop === 'boolean') {
    alwaysOnTop = state.alwaysOnTop;
  }
  enforceAlwaysOnTop(win);
  if (state && state.channel) {
    const label = state.channel.label || state.channel.name || 'Chat';
    try {
      win.setTitle('MiniChat · ' + label);
    } catch (_) {}
  }
  if (state) {
    try {
      win.setBackgroundColor(state.theme === 'light' ? '#ffffff' : '#313338');
    } catch (_) {}
  }
}

function createWindow(channelId) {
  const existing = windows.get(channelId);
  if (existing && !existing.isDestroyed()) {
    try {
      if (existing.isMinimized()) existing.restore();
      existing.show();
      existing.focus();
      enforceAlwaysOnTop(existing);
    } catch (_) {}
    return { ok: true, existing: true };
  }

  const bounds = boundsFor(channelId);
  const win = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    minWidth: 320,
    minHeight: 260,
    frame: false,
    show: false,
    resizable: true,
    movable: true,
    minimizable: true,
    maximizable: true,
    fullscreenable: false,
    skipTaskbar: false,
    alwaysOnTop,
    backgroundColor: '#313338',
    title: 'MiniChat',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: true,
      backgroundThrottling: false,
      additionalArguments: ['--minichat-channel=' + channelId],
    },
  });

  windows.set(channelId, win);
  const webContentsId = win.webContents.id;
  windowOwners.set(webContentsId, channelId);

  const reveal = () => {
    if (win.isDestroyed()) return;
    try {
      const wasVisible = win.isVisible();
      if (!wasVisible) win.show();
      // Always re-apply, even if Electron already made this window visible.
      // A second pop-out can otherwise be shown without the TOPMOST style.
      enforceAlwaysOnTop(win);
      if (!wasVisible) log('window shown', channelId, 'alwaysOnTop', win.isAlwaysOnTop());
    } catch (err) {
      log('reveal failed', channelId, String(err));
    }
  };
  win.once('ready-to-show', reveal);
  setTimeout(reveal, 1200);
  win.webContents.on('console-message', (...args) => {
    const details = args[1];
    const message = details && typeof details === 'object' ? details.message : args[2];
    log('renderer console', channelId, String(message || ''));
  });
  win.webContents.on('render-process-gone', (_event, details) => log('renderer gone', channelId, details));
  win.webContents.on('did-finish-load', () => {
    log('renderer loaded', channelId);
    applyZoom(win);
    const current = states.get(channelId);
    if (current && !win.isDestroyed()) {
      try {
        win.webContents.send('state', current);
      } catch (_) {}
    }
  });
  win.webContents.on('did-fail-load', (_event, code, description) => {
    log('load failed', channelId, code, description);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    // The renderer only displays our bundled index.html. Never navigate away.
    if (!url.startsWith('file://')) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
    }
  });
  win.on('move', () => rememberBounds(channelId, win));
  win.on('resize', () => rememberBounds(channelId, win));
  win.on('closed', () => {
    if (windows.get(channelId) === win) windows.delete(channelId);
    windowOwners.delete(webContentsId);
    const requestedByPlugin = closingByPlugin.delete(channelId);
    if (!shuttingDown && !requestedByPlugin) {
      queue.push({ type: 'closed', channelId, ts: Date.now() });
      log('window closed by user', channelId);
    }
  });

  applyWindowOptions(win, states.get(channelId));
  applyZoom(win);
  win.loadFile(path.join(__dirname, 'app', 'index.html')).catch((err) => log('loadFile failed', String(err)));
  log('window opened', channelId, 'bounds', bounds, 'alwaysOnTop', alwaysOnTop);
  return { ok: true, existing: false };
}

function closeWindow(channelId, byPlugin = true) {
  const win = windows.get(channelId);
  if (!win || win.isDestroyed()) return false;
  if (byPlugin) closingByPlugin.add(channelId);
  else closingByPlugin.delete(channelId);
  win.close();
  return true;
}

function closeAllWindows(byPlugin = true) {
  if (byPlugin) {
    for (const channelId of windows.keys()) closingByPlugin.add(channelId);
  }
  for (const win of windows.values()) {
    if (!win.isDestroyed()) win.close();
  }
}

function sendToWindow(channelId, channel, payload) {
  const win = windows.get(channelId);
  if (!win || win.isDestroyed()) return false;
  try {
    win.webContents.send(channel, payload);
    return true;
  } catch (_) {
    return false;
  }
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('body_too_large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return reject(new Error('body_must_be_object'));
        }
        resolve(parsed);
      } catch (_) {
        reject(new Error('invalid_json'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  if (res.writableEnded) return;
  const text = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
}

async function handleHttp(req, res) {
  let url;
  try {
    url = new URL(req.url, 'http://' + HOST + ':' + PORT);
  } catch (_) {
    return sendJson(res, 400, { ok: false, error: 'bad_url' });
  }

  if (req.headers['x-minichat-token'] !== TOKEN) {
    return sendJson(res, 403, { ok: false, error: 'forbidden' });
  }

  let body = {};
  if (req.method === 'POST') {
    try {
      body = await readJson(req);
    } catch (err) {
      return sendJson(res, err.message === 'body_too_large' ? 413 : 400, { ok: false, error: err.message });
    }
  }

  try {
    if (req.method === 'GET' && url.pathname === '/health') {
      return sendJson(res, 200, {
        ok: true,
        app: 'minichat-helper',
        version: VERSION,
        pid: process.pid,
        windows: Array.from(windows.keys()),
      });
    }

    if (req.method === 'GET' && url.pathname === '/windows') {
      return sendJson(res, 200, { ok: true, channels: Array.from(windows.keys()) });
    }

    if (req.method === 'POST' && url.pathname === '/open') {
      const channelId = String(body.channelId || '');
      if (!validChannelId(channelId)) return sendJson(res, 400, { ok: false, error: 'bad_channel' });
      lastPollAt = Date.now();
      return sendJson(res, 200, createWindow(channelId));
    }

    if (req.method === 'POST' && url.pathname === '/state') {
      const channelId = String(body.channelId || '');
      if (!validChannelId(channelId)) return sendJson(res, 400, { ok: false, error: 'bad_channel' });
      if (!windows.has(channelId)) return sendJson(res, 404, { ok: false, error: 'window_not_open' });
      const state = body.state;
      if (!state || typeof state !== 'object') return sendJson(res, 400, { ok: false, error: 'bad_state' });
      lastPollAt = Date.now();
      state.channelId = channelId;
      state.helperVersion = VERSION;
      states.set(channelId, state);
      const win = windows.get(channelId);
      applyWindowOptions(win, state);
      if (win.isVisible()) enforceAlwaysOnTop(win);
      log('state', channelId, 'alwaysOnTop=' + state.alwaysOnTop, 'theme=' + state.theme, 'messages=' + (Array.isArray(state.messages) ? state.messages.length : -1), 'loading=' + state.loading);
      sendToWindow(channelId, 'state', state);
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && url.pathname === '/send-result') {
      const channelId = String(body.channelId || '');
      const result = {
        requestId: String(body.requestId || ''),
        ok: body.ok === true,
        error: typeof body.error === 'string' ? body.error : null,
      };
      const delivered = sendToWindow(channelId, 'send-result', result);
      return sendJson(res, 200, { ok: true, delivered });
    }

    if (req.method === 'POST' && url.pathname === '/autocomplete-result') {
      const channelId = String(body.channelId || '');
      const result = {
        requestId: String(body.requestId || ''),
        ok: body.ok === true,
        items: Array.isArray(body.items) ? body.items : [],
        error: typeof body.error === 'string' ? body.error : null,
      };
      const delivered = sendToWindow(channelId, 'autocomplete-result', result);
      return sendJson(res, 200, { ok: true, delivered });
    }

    if (req.method === 'POST' && url.pathname === '/emoji-result') {
      const channelId = String(body.channelId || '');
      const result = {
        requestId: String(body.requestId || ''),
        ok: body.ok === true,
        items: Array.isArray(body.items) ? body.items : [],
        error: typeof body.error === 'string' ? body.error : null,
      };
      const delivered = sendToWindow(channelId, 'emoji-result', result);
      return sendJson(res, 200, { ok: true, delivered });
    }

    if (req.method === 'POST' && url.pathname === '/close') {
      const channelId = String(body.channelId || '');
      const closed = closeWindow(channelId);
      return sendJson(res, 200, { ok: true, closed });
    }

    if (req.method === 'POST' && url.pathname === '/close-all') {
      states.clear();
      closeAllWindows();
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'GET' && url.pathname === '/commands') {
      lastPollAt = Date.now();
      const picked = queue.splice(0, queue.length);
      return sendJson(res, 200, { ok: true, commands: picked, windows: Array.from(windows.keys()) });
    }

    if (DEBUG && req.method === 'POST' && url.pathname === '/debug/eval') {
      const channelId = String(body.channelId || '');
      const win = windows.get(channelId);
      if (!win) return sendJson(res, 404, { ok: false, error: 'window_not_open' });
      const value = await win.webContents.executeJavaScript(String(body.code || ''), true);
      return sendJson(res, 200, { ok: true, value });
    }

    if (DEBUG && req.method === 'POST' && url.pathname === '/debug/topmost') {
      const channelId = String(body.channelId || '');
      const win = windows.get(channelId);
      if (!win) return sendJson(res, 404, { ok: false, error: 'window_not_open' });
      const mode = String(body.mode || 'default');
      if (mode === 'screen') win.setAlwaysOnTop(true, 'screen-saver');
      else if (mode === 'floating') win.setAlwaysOnTop(true, 'floating');
      else if (mode === 'toggle') { win.setAlwaysOnTop(false); win.setAlwaysOnTop(true); }
      else if (mode === 'show') { win.show(); win.setAlwaysOnTop(true); }
      else if (mode === 'focus') { win.focus(); win.setAlwaysOnTop(true); }
      else win.setAlwaysOnTop(true);
      return sendJson(res, 200, { ok: true, mode, after: win.isAlwaysOnTop(), visible: win.isVisible() });
    }

    if (DEBUG && req.method === 'POST' && url.pathname === '/debug/mouse') {
      const channelId = String(body.channelId || '');
      const win = windows.get(channelId);
      if (!win) return sendJson(res, 404, { ok: false, error: 'window_not_open' });
      const x = Math.round(Number(body.x));
      const y = Math.round(Number(body.y));
      if (!Number.isFinite(x) || !Number.isFinite(y)) return sendJson(res, 400, { ok: false, error: 'bad_point' });
      win.webContents.sendInputEvent({ type: 'mouseMove', x, y });
      win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
      win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
      return sendJson(res, 200, { ok: true });
    }

    if (DEBUG && req.method === 'GET' && url.pathname === '/debug/state') {
      const channelId = String(url.searchParams.get('channelId') || '');
      return sendJson(res, 200, { ok: true, globalAlwaysOnTop: alwaysOnTop, state: states.get(channelId) || null });
    }

    if (DEBUG && req.method === 'GET' && url.pathname === '/debug/bounds') {
      const items = Array.from(windows.entries()).map(([channelId, win]) => ({
        channelId,
        bounds: win.getBounds(),
        alwaysOnTop: win.isAlwaysOnTop(),
        visible: win.isVisible(),
        title: win.getTitle(),
      }));
      return sendJson(res, 200, { ok: true, windows: items, queueLength: queue.length });
    }

    if (DEBUG && req.method === 'GET' && url.pathname === '/debug/screenshot') {
      const channelId = String(url.searchParams.get('channelId') || '');
      const win = windows.get(channelId);
      if (!win) return sendJson(res, 404, { ok: false, error: 'window_not_open' });
      const image = await win.webContents.capturePage();
      const out = path.join(dataDir, 'debug-' + channelId + '.png');
      fs.writeFileSync(out, image.toPNG());
      return sendJson(res, 200, { ok: true, path: out, width: image.getSize().width, height: image.getSize().height });
    }

    return sendJson(res, 404, { ok: false, error: 'not_found' });
  } catch (err) {
    log('http handler error', req.method, url.pathname, String(err));
    return sendJson(res, 500, { ok: false, error: 'internal' });
  }
}

function registerIpc() {
  ipcMain.handle('mini:get-state', (event, channelId) => {
    const owner = windowOwners.get(event.sender.id);
    if (!owner || owner !== channelId) return { state: null, version: VERSION };
    return { state: states.get(channelId) || null, version: VERSION };
  });

  ipcMain.handle('mini:get-zoom', (event) => {
    if (!windowOwners.has(event.sender.id)) return null;
    return zoomInfo();
  });

  ipcMain.on('mini:zoom-in', (event) => {
    if (!windowOwners.has(event.sender.id)) return;
    setZoomIndex(zoomIndex + 1);
  });

  ipcMain.on('mini:zoom-out', (event) => {
    if (!windowOwners.has(event.sender.id)) return;
    setZoomIndex(zoomIndex - 1);
  });

  ipcMain.on('mini:send', (event, payload) => {
    const channelId = windowOwners.get(event.sender.id);
    if (!channelId || !payload || typeof payload !== 'object') return;
    const text = typeof payload.text === 'string' ? payload.text : '';
    const requestId = String(payload.requestId || '');
    const replyToMessageId = typeof payload.replyToMessageId === 'string' ? payload.replyToMessageId : '';
    if (!requestId) return;
    queue.push({ type: 'send', channelId, text, replyToMessageId, requestId, ts: Date.now() });
  });

  ipcMain.on('mini:refresh', (event) => {
    const channelId = windowOwners.get(event.sender.id);
    if (channelId) queue.push({ type: 'refresh', channelId, ts: Date.now() });
  });

  ipcMain.on('mini:close', (event) => {
    const channelId = windowOwners.get(event.sender.id);
    // User pressed the X in the pop-out: this is NOT a plugin-requested close.
    // Queue a "closed" notice so the plugin drops its session instead of
    // treating the missing window as a crash and reopening it immediately.
    if (channelId) closeWindow(channelId, false);
  });

  ipcMain.on('mini:minimize', (event) => {
    const channelId = windowOwners.get(event.sender.id);
    const win = channelId && windows.get(channelId);
    if (win && !win.isDestroyed()) win.minimize();
  });

  ipcMain.on('mini:jump', (event, payload) => {
    const channelId = windowOwners.get(event.sender.id);
    if (!channelId || !payload || typeof payload !== 'object') return;
    queue.push({ type: 'jump', channelId, requestId: String(payload.requestId || ''), ts: Date.now() });
  });

  ipcMain.on('mini:react', (event, payload) => {
    const channelId = windowOwners.get(event.sender.id);
    if (!channelId || !payload || typeof payload !== 'object') return;
    queue.push({
      type: 'react',
      channelId,
      messageId: String(payload.messageId || ''),
      emoji: String(payload.emoji || ''),
      requestId: String(payload.requestId || ''),
      ts: Date.now(),
    });
  });

  ipcMain.on('mini:edit', (event, payload) => {
    const channelId = windowOwners.get(event.sender.id);
    if (!channelId || !payload || typeof payload !== 'object') return;
    queue.push({
      type: 'edit',
      channelId,
      messageId: String(payload.messageId || ''),
      text: typeof payload.text === 'string' ? payload.text : '',
      requestId: String(payload.requestId || ''),
      ts: Date.now(),
    });
  });

  ipcMain.on('mini:delete', (event, payload) => {
    const channelId = windowOwners.get(event.sender.id);
    if (!channelId || !payload || typeof payload !== 'object') return;
    queue.push({
      type: 'delete',
      channelId,
      messageId: String(payload.messageId || ''),
      requestId: String(payload.requestId || ''),
      ts: Date.now(),
    });
  });

  ipcMain.on('mini:typing', (event) => {
    const channelId = windowOwners.get(event.sender.id);
    if (channelId) queue.push({ type: 'typing', channelId, ts: Date.now() });
  });

  ipcMain.on('mini:autocomplete', (event, payload) => {
    const channelId = windowOwners.get(event.sender.id);
    if (!channelId || !payload || typeof payload !== 'object') return;
    queue.push({
      type: 'autocomplete',
      channelId,
      query: typeof payload.query === 'string' ? payload.query.slice(0, 40) : '',
      requestId: String(payload.requestId || ''),
      ts: Date.now(),
    });
  });

  ipcMain.on('mini:list-emojis', (event, payload) => {
    const channelId = windowOwners.get(event.sender.id);
    if (!channelId || !payload || typeof payload !== 'object') return;
    const requestId = String(payload.requestId || '');
    if (!requestId) return;
    queue.push({ type: 'emojis', channelId, requestId, ts: Date.now() });
  });

  ipcMain.on('mini:open-external', (event, rawUrl) => {
    if (!windowOwners.has(event.sender.id) || typeof rawUrl !== 'string') return;
    let url;
    try {
      url = new URL(rawUrl);
    } catch (_) {
      return;
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
    shell.openExternal(url.href).catch(() => {});
  });
}

function createTray() {
  try {
    trayIcon = nativeImage.createFromPath(path.join(__dirname, 'app', 'tray.png'));
    if (trayIcon.isEmpty()) trayIcon = nativeImage.createEmpty();
    tray = new Tray(trayIcon);
    tray.setToolTip('MiniChat Helper');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'MiniChat Helper ' + VERSION, enabled: false },
        { label: 'Open pop-outs from the MiniChat button in Discord', enabled: false },
        { type: 'separator' },
        {
          label: 'Quit',
          click: () => {
            app.quit();
          },
        },
      ])
    );
  } catch (err) {
    log('tray failed', String(err));
  }
}

function startServer() {
  return new Promise((resolve, reject) => {
    server = http.createServer((req, res) => {
      handleHttp(req, res).catch((err) => {
        log('unhandled http error', String(err));
        sendJson(res, 500, { ok: false, error: 'internal' });
      });
    });
    server.on('error', reject);
    server.listen(PORT, HOST, () => resolve());
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    // The user double-clicked the helper shortcut. Focus the newest popout if any.
    const list = Array.from(windows.values()).filter((w) => !w.isDestroyed());
    if (list.length) {
      try {
        list[list.length - 1].show();
        list[list.length - 1].focus();
      } catch (_) {}
    }
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    loadBounds();
    loadPreferences();
    registerIpc();
    try {
      await startServer();
      log('helper started', { version: VERSION, port: PORT, pid: process.pid, debug: DEBUG });
    } catch (err) {
      log('server failed', String(err));
      app.quit();
      return;
    }
    createTray();
    // If Discord or the plugin disappears without calling /close-all, do not
    // leave orphan pop-outs behind. The plugin polls every 220 ms while any
    // window is open, so 20 seconds of silence means it is gone.
    setInterval(() => {
      if (windows.size > 0 && Date.now() - lastPollAt > 20000) {
        log('watchdog: plugin stopped polling, closing pop-outs');
        states.clear();
        queue.length = 0;
        closeAllWindows(true);
      }
    }, 5000);
  });

  app.on('before-quit', () => {
    shuttingDown = true;
    for (const win of windows.values()) {
      if (!win.isDestroyed()) win.close();
    }
    if (server) {
      try {
        server.close();
      } catch (_) {}
    }
    if (tray) {
      try {
        tray.destroy();
      } catch (_) {}
    }
    log('helper stopping');
  });

  // Keep running in the tray with zero windows; Discord may ask for a popout later.
  app.on('window-all-closed', () => {});
}

module.exports = { VERSION, PORT, TOKEN };
