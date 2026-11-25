import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { electronPath } from './runtime.js';

const entry = fileURLToPath(new URL('./main.cjs', import.meta.url));
const inherited = new Set([
  'path', 'systemroot', 'windir', 'comspec', 'userprofile', 'appdata', 'localappdata',
  'homedrive', 'homepath', 'tmp', 'temp', 'home', 'user', 'logname', 'display', 'wayland_display',
  'xdg_runtime_dir', 'xdg_cache_home', 'dbus_session_bus_address', 'lang', 'language', 'lc_all',
]);

export function createDesktop({ home, stateDir, characters, geometry, selected, choose, galleryUrl, menu, presentation, nativeMenu }) {
  const abort = new AbortController();
  const nonce = 'dsh-pet-ai-girls-' + randomUUID();
  const pipe = process.platform === 'win32' ? '\\\\.\\pipe\\' + nonce : join(tmpdir(), nonce + '.sock');
  let child;
  let connection;
  let current = selected;
  let pendingMotion = null;
  let state = { status: 'starting' };
  let restarts = 0;

  function send(message) {
    if (connection?.writable) connection.write(JSON.stringify(message) + '\n');
  }

  const bridge = createServer((socket) => {
    if (connection || abort.signal.aborted) {
      socket.destroy();
      return;
    }
    connection = socket;
    socket.on('error', () => socket.destroy());
    socket.on('close', () => { if (connection === socket) connection = null; });
    const messages = createInterface({ input: socket });
    messages.on('line', (line) => {
      let reply;
      try { reply = JSON.parse(line); } catch { return; }
      if (reply.type === 'ready') {
        send({
          type: 'setup', role: current, characters, frame: geometry.frame,
          visibleHeight: geometry.visibleHeight, menu, presentation: presentation(),
        });
      } else if (reply.type === 'choose') {
        choose(reply.id);
      } else if (reply.type === 'menu') {
        void nativeMenu(reply.input);
      } else if (reply.type === 'gallery') {
        send({ type: 'gallery', url: galleryUrl() });
      } else if (reply.type === 'playback' || reply.type === 'window') {
        state = { ...state, ...reply.state };
        if (['ready', 'hidden'].includes(state.status) && pendingMotion) {
          if (current.clips[pendingMotion.action]) send(pendingMotion);
          pendingMotion = null;
        }
      } else if (reply.type === 'error') {
        state = { ...state, error: reply.message };
        console.warn('[dsh-pet-ai-girls] ' + reply.message);
      }
    });
  });

  function launch(executable) {
    if (abort.signal.aborted) return;
    state = { status: 'starting' };
    child = spawn(executable, [entry, stateDir, pipe], {
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => inherited.has(key.toLowerCase()))),
      stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true,
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk.toString()).slice(-1500); });
    child.on('error', (error) => {
      state = { status: 'unavailable', error: error.message };
      console.warn('[dsh-pet-ai-girls] ' + error.message);
    });
    child.once('exit', (code, signal) => {
      child = null;
      if (abort.signal.aborted) return;
      state = { status: 'closed', exitCode: code, signal };
      if (code || signal) console.warn('[dsh-pet-ai-girls] Desktop process exited:', code ?? signal, stderr.trim());
      if (code && restarts < 1) {
        restarts += 1;
        const retry = setTimeout(() => launch(executable), 900);
        retry.unref();
      }
    });
  }

  return {
    status: () => ({ ...state }),
    select(role, view) {
      const changed = role !== current;
      current = role;
      if (changed) {
        pendingMotion = null;
        send({ type: 'select', role, presentation: view });
      }
    },
    present(view) { send({ type: 'present', presentation: view }); },
    play(action, mode, next) {
      const message = { type: 'play', action, mode, next };
      if (['ready', 'hidden'].includes(state.status)) send(message);
      else pendingMotion = message;
    },
    home() { send({ type: 'home' }); },
    bubble(bubble) { send({ type: 'bubble', bubble }); },
    panel(panel, url) { send({ type: 'panel', panel, url }); },
    open(url) { send({ type: 'open', url }); },
    async start() {
      if (process.env.DSH_PET_AI_NO_DESKTOP === '1') {
        state = { status: 'disabled' };
        return;
      }
      try {
        const executable = await electronPath(home, stateDir, abort.signal);
        if (abort.signal.aborted) return;
        await new Promise((ready, reject) => {
          bridge.once('error', reject);
          bridge.listen(pipe, ready);
        });
        if (abort.signal.aborted) bridge.close();
        else launch(executable);
      } catch (error) {
        if (abort.signal.aborted) return;
        state = { status: 'unavailable', error: error.message };
        console.warn('[dsh-pet-ai-girls] ' + error.message);
      }
    },
    stop() {
      abort.abort();
      connection?.end();
      if (bridge.listening) bridge.close();
      if (!child) return;
      const running = child;
      const timer = setTimeout(() => {
        if (running.exitCode === null) running.kill();
      }, 1500);
      timer.unref();
      running.once('exit', () => clearTimeout(timer));
    },
  };
}
