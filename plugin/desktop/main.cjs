const { app, BrowserWindow, ipcMain, Menu, screen, shell } = require('electron');
const { mkdirSync } = require('node:fs');
const { join } = require('node:path');
const { createInterface } = require('node:readline');
const { createConnection } = require('node:net');

const profile = join(process.argv[2], 'window');
mkdirSync(profile, { recursive: true });
app.setName('AI 娘桌宠');
app.setPath('userData', profile);

let window;
let role;
let frame;
let visibleHeight;
let characters;
let hitBox;
let windowSize;
let dragging;
let ignoring;
let pointerTimer;
let connection;
const margin = 40;
let menu;
let view = { display: 'desktop', sleeping: false, extensions: [] };
let painted = false;
let panelWindow;
let movement;

function report(type, values = {}) {
  if (connection?.writable) connection.write(JSON.stringify({ type, ...values }) + '\n');
}

function placement(next, anchor) {
  const [left, top, right, bottom] = next.bounds;
  const scale = visibleHeight / (bottom - top);
  hitBox = [left, top, right, bottom].map((value) => Math.round(value * scale));
  windowSize = { width: Math.round(frame[0] * scale), height: Math.round(frame[1] * scale) };
  const workArea = screen.getDisplayNearestPoint(anchor || screen.getCursorScreenPoint()).workArea;
  const x = anchor ? Math.max(workArea.x + hitBox[2] - hitBox[0],
    Math.min(anchor.x, workArea.x + workArea.width)) : workArea.x + workArea.width - margin;
  const y = anchor ? Math.max(workArea.y + visibleHeight,
    Math.min(anchor.y, workArea.y + workArea.height)) : workArea.y + workArea.height - margin;
  return {
    x: Math.round(x - hitBox[2]), y: Math.round(y - hitBox[3]),
    ...windowSize,
  };
}

function stopMoving() { clearInterval(movement); movement = null; }

function moveDuringClip(duration) {
  stopMoving();
  if (!desktopEnabled() || dragging) return;
  const bounds = window.getBounds();
  const foot = { x: bounds.x + hitBox[2], y: bounds.y + hitBox[3] };
  const { workArea } = screen.getDisplayNearestPoint(foot);
  const left = workArea.x + 20 - hitBox[0];
  const right = workArea.x + workArea.width - 20 - hitBox[2];
  const direction = bounds.x >= (left + right) / 2 ? -1 : 1;
  const dx = Math.max(left, Math.min(right, bounds.x + direction * 85)) - bounds.x;
  if (Math.abs(dx) < 2) return;
  const ms = Number.isFinite(duration) ? Math.max(800, (duration - 2) * 1000) : 2800;
  const started = Date.now();
  movement = setInterval(() => {
    const progress = Math.min(1, (Date.now() - started) / ms);
    const fraction = progress * progress * (3 - 2 * progress);
    window.setBounds({ x: Math.round(bounds.x + dx * fraction), y: bounds.y, ...windowSize }, false);
    if (progress >= 1) stopMoving();
  }, 40);
}

function resizeFor(next) {
  const previous = window.getBounds();
  const anchor = { x: previous.x + hitBox[2], y: previous.y + hitBox[3] };
  window.setBounds(placement(next, anchor), false);
}

function updatePointer() {
  if (!window?.isVisible()) return;
  const point = screen.getCursorScreenPoint();
  const bounds = window.getBounds();
  const x = point.x - bounds.x;
  const y = point.y - bounds.y;
  const padding = 12;
  const next = !dragging && (x < hitBox[0] - padding || x > hitBox[2] + padding ||
    y < hitBox[1] - padding || y > hitBox[3] + padding);
  if (next !== ignoring) {
    ignoring = next;
    window.setIgnoreMouseEvents(next);
  }
}

function sendToWindow(channel, value) {
  if (window && !window.isDestroyed()) window.webContents.send(channel, value);
}

function desktopEnabled() { return view.display === 'desktop' || view.display === 'both'; }

function present(next) {
  view = next;
  if (!window || !painted) return;
  if (desktopEnabled() && !window.isVisible()) window.showInactive();
  else if (!desktopEnabled() && window.isVisible()) window.hide();
  updatePointer();
  report('window', { state: { status: desktopEnabled() ? 'ready' : 'hidden' } });
}

function localUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      ? url : null;
  } catch { return null; }
}

function showPanel(kind, url) {
  if (!['chat', 'weather'].includes(kind)) return;
  const base = localUrl(url);
  if (!base || base.pathname !== '/dsh-pet-ai-girls/') return;
  if (!panelWindow) {
    panelWindow = new BrowserWindow({
      width: 420, height: 510, minWidth: 320, minHeight: 330,
      show: false, autoHideMenuBar: true, title: '桌宠工具',
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
    });
    panelWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    panelWindow.webContents.on('will-navigate', (event) => event.preventDefault());
    panelWindow.on('closed', () => { panelWindow = null; });
  }
  const address = new URL('panel.html', base);
  address.searchParams.set('type', kind);
  void panelWindow.loadURL(address.href).then(() => panelWindow?.show()).catch((error) =>
    report('error', { message: error.message }));
}

function setup(message) {
  if (window) return;
  ({ role, frame, visibleHeight, characters, menu } = message);
  view = message.presentation;
  window = new BrowserWindow({
    ...placement(role), show: false, transparent: true, frame: false, resizable: false,
    alwaysOnTop: true, skipTaskbar: true, hasShadow: false, title: 'AI 娘桌宠',
    backgroundColor: '#00000000',
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true,
      nodeIntegration: false, backgroundThrottling: false,
    },
  });
  window.webContents.on('preload-error', (_event, _path, error) => {
    report('error', { message: error.message });
  });
  window.webContents.on('console-message', (event) => {
    if (event.level === 'error') report('error', { message: event.message });
  });
  window.webContents.on('render-process-gone', (_event, details) => {
    report('error', { message: 'Desktop renderer exited: ' + details.reason });
    app.exit(1);
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.on('closed', () => app.quit());
  pointerTimer = setInterval(updatePointer, 40);
  report('window', { state: { status: 'loading' } });
  void window.loadFile(join(__dirname, 'pet.html')).catch((error) => {
    report('error', { message: error.message });
    app.exit(1);
  });
}

function isPetWindow(event) {
  return window && event.sender === window.webContents;
}

ipcMain.handle('pet:initial', (event) => isPetWindow(event) ? role : null);
ipcMain.on('pet:playback', (event, info) => {
  if (!isPetWindow(event) || info?.id !== role.id || !role.clips[info.action]) return;
  if (info.status === 'playing') {
    if (info.mode === 'move') moveDuringClip(info.duration);
    else stopMoving();
  } else if (info.status === 'ended') stopMoving();
  if (info.status === 'playing' && !painted) {
    painted = true;
    present(view);
  }
  report('playback', { state: {
    status: painted ? (desktopEnabled() ? 'ready' : 'hidden') : 'starting',
    role: role.id, action: info.action, playback: info.status, visibleHeight,
    windowBounds: { width: window.getBounds().width, height: window.getBounds().height },
  } });
});
ipcMain.on('pet:drag', (event, phase) => {
  if (!isPetWindow(event)) return;
  if (phase === 'start' && !dragging) {
    stopMoving();
    const start = screen.getCursorScreenPoint();
    const [x, y] = window.getPosition();
    dragging = { start, last: start, x, y };
  } else if (phase === 'move' && dragging) {
    const point = screen.getCursorScreenPoint();
    if (point.x === dragging.last.x && point.y === dragging.last.y) return;
    dragging.last = point;
    // Reuse the role's logical size. Windows can round the live bounds each time
    // a transparent window moves at fractional DPI.
    window.setBounds({
      x: dragging.x + point.x - dragging.start.x,
      y: dragging.y + point.y - dragging.start.y,
      ...windowSize,
    }, false);
  } else if (phase === 'stop') {
    dragging = null;
    updatePointer();
  }
});
function requestMenu(command, values = {}) {
  report('menu', { input: { command, ...values } });
}

function playItems(items, mode = 'manual') {
  return items.map(({ label, action }) => {
    const ready = Object.hasOwn(role.clips, action);
    return {
      label: ready ? label : label + '（待补素材）', enabled: ready,
      click: () => requestMenu('play', { action, mode }),
    };
  });
}

function groupedActions() {
  const groups = menu.groups.map(({ label, items }) => ({ label, submenu: playItems(items, label === '移动' ? 'move' : 'manual') }));
  const seen = new Set(menu.groups.flatMap(({ items }) => items.map(({ action }) => action)));
  const extra = Object.keys(role.clips).filter((action) => !seen.has(action));
  if (extra.length) groups.push({ label: '本角色动作', submenu: playItems(extra.map((action) => ({ label: action, action }))) });
  return groups;
}

function extraMenus() {
  const entries = view.extensions.filter(({ target }) => target === 'desktop' || target === 'both');
  return [
    ...menu.thirdParty.map(({ label }) => ({ label: label + '（玩法素材待补）', enabled: false })),
    ...entries.map(({ owner, label }) => ({ label, click: () => requestMenu('menu-click', { owner, label }) })),
  ];
}

ipcMain.on('pet:menu', (event) => {
  if (!isPetWindow(event) || dragging) return;
  const command = (label, action, values) => ({ label, click: () => requestMenu(action, values) });
  Menu.buildFromTemplate([
    { label: role.name, enabled: false },
    command('打开软件', 'open'),
    command('查看余额', 'balance'),
    command('查询天气', 'weather'),
    command('碎碎念', 'whisper'),
    command('对话', 'panel', { panel: 'chat' }),
    { label: '配图', submenu: [command('当前角色立绘', 'whisper', { image: true })] },
    command(view.sleeping ? '起来' : '睡觉', view.sleeping ? 'wake' : 'sleep'),
    { type: 'separator' },
    { label: '切换角色', submenu: characters.map((item) => ({
      label: item.name, type: 'radio', checked: item.id === role.id,
      click: () => report('choose', { id: item.id }),
    })) },
    { label: '彩蛋', submenu: playItems(menu.extras) },
    { label: '动作', submenu: groupedActions() },
    { label: '播放动作', submenu: playItems(Object.keys(role.clips).map((action) => ({ label: action, action }))) },
    { type: 'separator' },
    { label: '显示位置', submenu: Object.entries(menu.display).map(([value, label]) => ({
      label, type: 'radio', checked: value === view.display, click: () => requestMenu('display', { value }),
    })) },
    command('重载配置', 'reload'),
    command('回到初始位置', 'home'),
    { label: '更多', submenu: extraMenus() },
    { label: '打开角色图鉴', click: () => report('gallery') },
  ]).popup({ window });
});

ipcMain.on('pet:wake', (event) => {
  if (isPetWindow(event)) requestMenu('wake');
});

function receive(message) {
  switch (message.type) {
    case 'setup': setup(message); break;
    case 'select':
      if (!window) break;
      dragging = null;
      role = message.role;
      present(message.presentation);
      resizeFor(role);
      if (!window.webContents.isLoading()) sendToWindow('pet:role', role);
      break;
    case 'play':
      if (window && role.clips[message.action]) sendToWindow('pet:play', message);
      break;
    case 'present': present(message.presentation); break;
    case 'home':
      stopMoving();
      if (window) window.setBounds(placement(role), false);
      break;
    case 'bubble': sendToWindow('pet:bubble', message.bubble); break;
    case 'panel': showPanel(message.panel, message.url); break;
    case 'open':
      void shell.openExternal('dsh://open').catch(() => {
        const url = localUrl(message.url);
        if (url) void shell.openExternal(url.href);
      });
      break;
    case 'gallery':
      if (typeof message.url === 'string' && /^http:\/\/127\.0\.0\.1:\d+\/dsh-pet-ai-girls\/$/.test(message.url)) {
        void shell.openExternal(message.url);
      }
      break;
  }
}

if (!app.requestSingleInstanceLock()) {
  app.exit(0);
} else {
  app.on('before-quit', () => {
    clearInterval(pointerTimer);
    stopMoving();
    connection?.destroy();
  });
  void app.whenReady().then(() => {
    connection = createConnection(process.argv[3]);
    connection.on('error', () => app.exit(1));
    connection.on('close', () => app.quit());
    const lines = createInterface({ input: connection });
    lines.on('line', (line) => {
      try { receive(JSON.parse(line)); } catch (error) { report('error', { message: error.message }); }
    });
    connection.once('connect', () => report('ready'));
  });
}
