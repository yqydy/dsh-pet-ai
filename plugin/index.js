import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { homedir } from 'node:os';
import { createDesktop } from './desktop/controller.js';
import { createHostTools, readData, writeData } from './host-tools.js';

export const name = 'dsh-pet-ai-girls';
export const inject = ['webServer', 'commands'];

const root = dirname(fileURLToPath(import.meta.url));
const VISUAL_ROOT = join(root, 'visual');
const VISUAL_ROOT_PREFIX = VISUAL_ROOT + sep;
const ROUTE_PREFIX = '/' + name;
const DEFAULT_ROLE = 'deepseek';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
};
const version = readJson(join(root, 'package.json')).version;
const geometry = readJson(join(root, 'desktop', 'geometry.json'));
const menu = readJson(join(VISUAL_ROOT, 'menu-schema.json'));
const movingActions = new Set(menu.groups.find(({ label }) => label === '移动')?.items.map(({ action }) => action));

function readJson(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    if (fallback !== undefined) return fallback;
    throw error;
  }
}

function roleData(id) {
  const prefix = 'girl-' + id;
  const { pets, animations, animationWeights, whisperPrompt, chatMemoryRounds } =
    readJson(join(root, 'packs', prefix + '-config.json'));
  const { idle, clicks, drag, turn, categories, events } = animations;
  const sleep = Array.isArray(animations.sleep) ? animations.sleep : [];
  const actions = [...new Set([
    ...idle, ...clicks, ...drag, ...turn, ...categories.flatMap((item) => item.actions),
    ...Object.values(events).flat(Infinity),
    ...(animations.moves?.actions ?? []).map(({ name }) => name),
    ...sleep.flatMap((entry) => [...entry.start, ...entry.loop, ...entry.end]),
    ...(animations.baifan ?? []),
  ])];
  const clips = Object.fromEntries(actions.map((action) => [
    action, join(root, 'packs', prefix + '-animation', action + '.webm'),
  ]).filter(([, path]) => existsSync(path)).map(([action, path]) => [action, pathToFileURL(path).href]));
  return {
    id, prefix, name: pets[0].name, bounds: geometry.roles[id], idle, clicks, drag, turn, categories,
    events, sleep, animationWeights, clips, persona: whisperPrompt,
    memoryRounds: Number.isInteger(chatMemoryRounds) ? Math.max(0, Math.min(chatMemoryRounds, 25)) : 5,
  };
}

function findRole(roles, input) {
  const value = String(input || '').trim().toLowerCase();
  if (!value) return undefined;
  return roles.find((role) => [role.id, role.prefix, role.name.toLowerCase()].includes(value)) ??
    roles.find((role) => role.name.toLowerCase().includes(value));
}

function publicRole({ id, prefix, name }) {
  return { id, prefix, name };
}

function workAnimationIndex(event) {
  switch (event?.type) {
    case 'turn/start': return 0;
    case 'tool/call': return event.data?.name === 'ask_user_question' ? 3 : 1;
    case 'tool/result': return 2;
    case 'approval/asked': return 3;
    case 'turn/end': {
      const reason = event.data?.reason?.kind;
      if (['error', 'failed', 'failure', 'timeout', 'max-tokens'].includes(reason)) return 5;
      if (['complete', 'completed', 'success', 'done'].includes(reason)) return 4;
      return null;
    }
    default: return null;
  }
}

function sendText(res, status, body, headers = {}) {
  const buf = Buffer.from(body, 'utf8');
  res.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'content-length': buf.length,
    ...headers,
  });
  res.end(buf);
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  });
  res.end(body);
}

/** 读取请求体（限 64KB，仅供 /api/switch 用） */
function readBody(req) {
  return new Promise((resolveBody, rejectBody) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 64 * 1024) {
        rejectBody(new Error('body too large'));
        try {
          req.destroy();
        } catch {
          /* ignore */
        }
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', rejectBody);
  });
}

/**
 * 流式发送文件（HEAD 只发头）。
 * 用 open 事件后再写头，避免文件在 stat 与 open 之间被删导致写头后立刻报错。
 */
function sendFile(req, res, file, contentType) {
  let size;
  try {
    size = statSync(file).size;
  } catch {
    sendText(res, 404, 'dsh-pet-ai-girls: not found');
    return;
  }
  const headers = {
    'content-type': contentType,
    'content-length': size,
    'cache-control': /index\.html$/.test(file) ? 'no-cache' : 'public, max-age=3600',
  };
  let status = 200;
  let bytes;
  if (contentType === 'video/webm') {
    headers['accept-ranges'] = 'bytes';
    const range = req.headers?.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      const hasStart = Boolean(match?.[1]);
      const start = hasStart ? Number(match[1]) : Math.max(0, size - Number(match?.[2]));
      const end = hasStart && match?.[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
      if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(start) ||
          !Number.isSafeInteger(end) || start > end || start >= size) {
        res.writeHead(416, { 'content-range': 'bytes */' + size });
        res.end();
        return;
      }
      status = 206;
      bytes = { start, end };
      headers['content-range'] = 'bytes ' + start + '-' + end + '/' + size;
      headers['content-length'] = end - start + 1;
    }
  }
  if ((req.method || 'GET') === 'HEAD') {
    res.writeHead(status, headers);
    res.end();
    return;
  }
  const stream = createReadStream(file, bytes);
  stream.once('open', () => {
    if (res.destroyed || res.writableEnded) {
      stream.destroy();
      return;
    }
    res.writeHead(status, headers);
    stream.pipe(res);
  });
  stream.once('error', () => {
    if (!res.headersSent) {
      sendText(res, 500, 'dsh-pet-ai-girls: read error');
    } else {
      res.destroy();
    }
  });
}

/** 把 `/dsh-pet-ai-girls/...` 的剩余路径映射到 visual/ 内的安全路径 */
function resolveVisualPath(rest) {
  let decoded;
  try {
    decoded = decodeURIComponent(rest);
  } catch {
    return { error: 400 };
  }
  // Windows 上 %5C 解出的反斜杠也是分隔符，resolve 后统一做前缀校验
  const target = resolve(VISUAL_ROOT, decoded);
  if (target !== VISUAL_ROOT && !target.startsWith(VISUAL_ROOT_PREFIX)) {
    return { error: 404 };
  }
  const ext = extname(target).toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(MIME, ext)) return { error: 404 };
  return { target, contentType: MIME[ext] };
}

/** 构造图鉴 / 切换路由的请求处理器（挂到 ctx.webServer.register 上） */

function localRequest(req) {
  const origin = req.headers?.origin;
  if (req.headers?.['sec-fetch-site'] === 'cross-site') return false;
  try { return !origin || new URL(origin).host === req.headers?.host; }
  catch { return false; }
}

function createHandler({ current, choose, characters, status, animationCount, state, invoke, media, panelData }) {
  return async (req, res) => {
    try {
      const method = (req.method || 'GET').toUpperCase();
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const path = url.pathname;
      const read = method === 'GET' || method === 'HEAD';
      if (path === ROUTE_PREFIX + '/api/switch') {
        if (method !== 'POST' && method !== 'GET') {
          return sendText(res, 405, 'Method not allowed', { allow: 'GET, POST' });
        }
        if (!localRequest(req)) return sendJson(res, 403, { ok: false, error: '请在本机图鉴中切换角色' });
        let id = url.searchParams.get('id');
        if (method === 'POST' && !id) {
          try {
            const value = JSON.parse(await readBody(req));
            id = value?.id ?? value?.prefix;
          } catch {
            return sendJson(res, 400, { ok: false, error: '无效的切换请求' });
          }
        }
        const active = choose(id);
        if (!active) return sendJson(res, 400, { ok: false, error: '未知角色', characters });
        return sendJson(res, 200, { ok: true, active, characters, desktop: status() });
      }
      if (path === ROUTE_PREFIX + '/api/command') {
        if (method !== 'POST') return sendText(res, 405, 'Method not allowed', { allow: 'POST' });
        if (!localRequest(req)) return sendJson(res, 403, { ok: false, error: '请在本机使用桌宠功能' });
        let input;
        try { input = JSON.parse(await readBody(req)); } catch {
          return sendJson(res, 400, { ok: false, error: '无效的请求' });
        }
        try { return sendJson(res, 200, { ok: true, ...(await invoke(input ?? {})) }); }
        catch (error) { return sendJson(res, 400, { ok: false, error: error.message }); }
      }
      if (!read) return sendText(res, 405, 'Method not allowed', { allow: 'GET, HEAD' });
      if (path === ROUTE_PREFIX + '/api/state') return sendJson(res, 200, state());
      if (path === ROUTE_PREFIX + '/api/panel') {
        const kind = url.searchParams.get('type');
        if (kind === 'chat') return sendJson(res, 200, panelData());
        if (kind === 'weather') return sendJson(res, 200, {});
        return sendJson(res, 404, { ok: false, error: '没有这个桌宠面板' });
      }
      if (path.startsWith(ROUTE_PREFIX + '/media/')) {
        const match = /^([a-z]+)\/([^/]+)\.webm$/.exec(path.slice((ROUTE_PREFIX + '/media/').length));
        let clip;
        try { if (match) clip = media(match[1], decodeURIComponent(match[2])); }
        catch { return sendText(res, 400, 'Bad path'); }
        return clip ? sendFile(req, res, clip, 'video/webm') : sendText(res, 404, 'Not found');
      }
      if (path === ROUTE_PREFIX + '/api/current') {
        return sendJson(res, 200, { ok: true, active: current(), characters });
      }
      if (path === ROUTE_PREFIX + '/health') {
        return sendJson(res, 200, {
          ok: true, name, version, active: current(), characters, animationCount: animationCount(), desktop: status(),
        });
      }
      if (path === ROUTE_PREFIX || path === ROUTE_PREFIX + '/') {
        return sendFile(req, res, join(VISUAL_ROOT, 'index.html'), MIME['.html']);
      }
      if (!path.startsWith(ROUTE_PREFIX + '/')) return sendText(res, 404, 'Not found');
      const mapped = resolveVisualPath(path.slice(ROUTE_PREFIX.length + 1));
      if (mapped.error !== undefined) return sendText(res, mapped.error, 'Not found');
      sendFile(req, res, mapped.target, mapped.contentType);
    } catch (error) {
      console.warn('[' + name + '] ' + error.message);
      if (res.headersSent) res.destroy();
      else sendJson(res, 500, { ok: false, error: '无法完成桌宠请求' });
    }
  };
}

export function apply(ctx) {
  const roles = Object.keys(geometry.roles).map(roleData);
  const characters = roles.map(publicRole);
  const home = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh');
  const stateDir = join(home, name);
  const stateFile = join(stateDir, 'state.json');
  const saved = readData(stateFile, null) ??
    readData(join(home, 'dsh-pet', 'pet', '.dsh-pet-ai-girls-active.json'), {});
  let selected = findRole(roles, saved.active) ?? findRole(roles, DEFAULT_ROLE);
  let display = Object.hasOwn(menu.display, saved.display) ? saved.display : 'desktop';
  let sleeping = false;
  let sleepSet = null;
  let sequence = 0;
  let motion = null;
  let bubble = null;
  let homeRevision = 0;
  const extensions = new Map();

  function save(active, surface) { writeData(stateFile, { active, display: surface }); }
  if (!existsSync(stateFile)) save(selected.id, display);

  function origin() {
    try { return ctx.webServer?.getOrigin?.() || ''; }
    catch { return ctx.webServer?.port ? 'http://127.0.0.1:' + ctx.webServer.port : ''; }
  }
  function galleryUrl() {
    const base = origin() || (ctx.webServer?.port ? 'http://127.0.0.1:' + ctx.webServer.port : '');
    return base ? base + ROUTE_PREFIX + '/' : null;
  }
  function entryUrl() {
    const base = origin() || galleryUrl();
    if (!base) return null;
    try {
      if (typeof ctx.connection?.authenticatedUrl === 'function') return ctx.connection.authenticatedUrl(base);
      const entries = [];
      ctx.emit?.(ctx.webServer, 'webserver/entry-url', base, entries);
      return entries.find((entry) => entry.open)?.url ?? base;
    } catch { return base; }
  }
  function choose(input) {
    const next = findRole(roles, input);
    if (!next) return null;
    if (next !== selected) {
      save(next.id, display);
      selected = next;
      sleeping = false;
      sleepSet = null;
      motion = null;
      bubble = null;
    }
    desktop.select(selected, presentation());
    return publicRole(selected);
  }
  function play(action, mode = 'manual', next = null) {
    if (!Object.hasOwn(selected.clips, action)) throw new Error('待补素材：' + action);
    if (sleeping && mode !== 'sleep') throw new Error('桌宠在睡觉，先叫醒它吧。');
    motion = { action, mode, next, seq: ++sequence };
    desktop.play(action, mode, next);
  }
  function ownImage() { return '/portraits/' + selected.id + '.webp'; }
  function show(text, options = {}) {
    const image = options.image === true ? ownImage() : undefined;
    bubble = { text, image, seq: ++sequence, until: Date.now() + 13000 };
    desktop.bubble({ ...bubble,
      image: image ? pathToFileURL(join(VISUAL_ROOT, 'portraits', selected.id + '.webp')).href : undefined,
    });
    if (options.whisper && selected.events.whisper[0] && !sleeping) {
      play(selected.events.whisper[0], 'manual');
    }
  }
  function presentMenus() {
    return [...extensions.values()].flatMap(({ items }) => items);
  }
  function presentation() {
    return { display, sleeping, extensions: presentMenus() };
  }
  function showOnDesktop() { return display === 'desktop' || display === 'both'; }
  const tools = createHostTools({ ctx, stateDir, version, show });

  function setDisplay(value) {
    if (!Object.hasOwn(menu.display, value)) throw new Error('无效的显示位置。');
    if (display !== value) {
      save(selected.id, value);
      display = value;
      desktop.present(presentation());
    }
  }

  function sleepChange(wake) {
    if (wake && !sleeping || !wake && sleeping) return;
    const previous = sleepSet;
    if (!wake) sleepSet = selected.sleep.find(({ start, loop, end }) =>
      [...start, ...loop, ...end].every((clip) => selected.clips[clip])) ?? null;
    sleeping = !wake;
    desktop.present(presentation());
    if (wake) {
      sleepSet = null;
      play(previous?.end[0] ?? selected.idle[0], 'manual');
    } else {
      const rest = selected.clips['原地小憩'] ? '原地小憩' : selected.idle[0];
      play(sleepSet?.start[0] ?? rest, 'sleep', sleepSet?.loop[0] ?? rest);
    }
  }

  function menuRegister(body) {
    const owner = String(body.owner ?? '').trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(owner)) throw new Error('菜单 owner 格式不正确。');
    if (body.op === 'delete') extensions.delete(owner);
    else if (body.op === 'events') {
      const entry = extensions.get(owner);
      const events = entry?.events ?? {};
      if (entry) entry.events = Object.create(null);
      return { events };
    } else {
      const target = ['desktop', 'web', 'both'].includes(body.target) ? body.target : 'both';
      const labels = Array.isArray(body.labels) ? [...new Set(body.labels)] : [];
      if (labels.length > 25 || labels.some((label) => typeof label !== 'string' ||
          !label.trim() || label.length > 80 || /[\x00-\x1f\x7f]/.test(label))) throw new Error('菜单名称不合法。');
      extensions.set(owner, { items: labels.map((label) => ({ owner, label, target })), events: Object.create(null) });
    }
    desktop.present(presentation());
    return {};
  }

  async function invoke(input) {
    const command = String(input.command ?? '');
    const maintenance = new Set(['wake', 'sleep', 'display', 'home', 'reload', 'choose', 'menu-register', 'menu-click', 'open']);
    if (sleeping && !maintenance.has(command)) throw new Error('桌宠在睡觉，先叫醒它吧。');
    switch (command) {
      case 'choose': {
        const role = choose(input.id);
        if (!role) throw new Error('找不到这个角色。');
        return { active: role };
      }
      case 'play': {
        const action = String(input.action ?? '');
        play(action, input.mode === 'move' && movingActions.has(action) ? 'move' : 'manual');
        return {};
      }
      case 'display': setDisplay(input.value); return { display };
      case 'sleep': sleepChange(false); return {};
      case 'wake': sleepChange(true); return {};
      case 'home': homeRevision++; desktop.home(); return {};
      case 'reload': {
        const next = roleData(selected.id);
        roles[roles.indexOf(selected)] = next;
        selected = next;
        sleeping = false;
        sleepSet = null;
        motion = null;
        desktop.select(selected, presentation());
        return {};
      }
      case 'open': desktop.open(entryUrl()); return {};
      case 'balance': return tools.balance();
      case 'weather': return tools.weather(input.city);
      case 'whisper': return tools.whisper(selected, input.image === true);
      case 'chat': return tools.chat(selected, input);
      case 'menu-register': return menuRegister(input);
      case 'menu-click': {
        const entry = extensions.get(input.owner);
        if (!entry?.items.some(({ label }) => label === input.label)) throw new Error('这个菜单项已移除。');
        entry.events[input.label] = selected.id;
        return {};
      }
      default: throw new Error('未知桌宠操作。');
    }
  }

  async function nativeMenu(input) {
    const { command } = input;
    if (command === 'panel') {
      desktop.panel(input.panel, galleryUrl());
      return;
    }
    try { await invoke(input); }
    catch (error) {
      show(error.message);
      if (command === 'weather') desktop.panel('weather', galleryUrl());
    }
  }

  const desktop = createDesktop({
    home, stateDir, characters, geometry, selected, menu, presentation,
    choose: (id) => { try { choose(id); } catch (error) { show(error.message); } },
    galleryUrl, nativeMenu,
  });
  ctx.effect(() => {
    void desktop.start();
    return desktop.stop;
  }, name + ': desktop window');

  function publicState() {
    return {
      ...presentation(), characters, homeRevision, motion, bubble, frame: geometry.frame,
      visibleHeight: geometry.visibleHeight, showOnDesktop: showOnDesktop(),
      role: { ...publicRole(selected), bounds: selected.bounds, idle: selected.idle, clicks: selected.clicks,
        drag: selected.drag, categories: selected.categories, turn: selected.turn,
        animationWeights: selected.animationWeights,
        clips: Object.fromEntries(Object.keys(selected.clips).map((action) => [
          action, ROUTE_PREFIX + '/media/' + selected.id + '/' + encodeURIComponent(action) + '.webm',
        ])) },
    };
  }

  const handler = createHandler({
    choose, characters, current: () => publicRole(selected), state: publicState, invoke,
    status: desktop.status, animationCount: () => Object.keys(selected.clips).length,
    panelData: () => ({ name: selected.name, messages: tools.history(selected) }),
    media: (id, action) => {
      const clips = roles.find((item) => item.id === id)?.clips;
      return clips && Object.hasOwn(clips, action) ? fileURLToPath(clips[action]) : null;
    },
  });
  ctx.effect(() => ctx.webServer.register({ path: ROUTE_PREFIX, kind: 'prefix', handler }),
    name + ': gallery');
  ctx.effect(() => ctx.commands.register({
    name: 'petgirl',
    description: '查看或切换 AI 娘桌宠',
    input: { hint: '[角色 ID 或名字 / show]' },
    handler: ({ rawInput }) => {
      const value = String(rawInput || '').trim();
      try {
        if (value === 'show' || value === '显示') {
          setDisplay('desktop');
          return { kind: 'success', text: '桌宠已恢复到桌面。' };
        }
        if (!value || value === 'list' || value === '列表') {
          return { kind: 'success', text: '当前桌宠：' + selected.name + '。可选：' +
            characters.map(({ id }) => id).join('、') };
        }
        const role = choose(value);
        return role ? { kind: 'success', text: '已切换为「' + role.name + '」。' } :
          { kind: 'error', text: '找不到角色「' + value + '」。' };
      } catch { return { kind: 'error', text: '保存当前桌宠失败。' }; }
    },
  }), name + ': /petgirl');

  if (typeof ctx.on === 'function') {
    ctx.effect(() => ctx.on('session/event', (_session, event) => {
      const index = workAnimationIndex(event);
      const action = index === null ? null : selected.events.workStatus[index];
      if (action && selected.clips[action] && !sleeping) play(action, 'work');
    }), name + ': session animations');
  }
}

export default { name, inject, apply };
