export function mount(base) {
  const shell = document.createElement('div');
  const shadow = shell.attachShadow({ mode: 'open' });
  const sheet = document.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = new URL('overlay.css', base).href;
  const box = document.createElement('div');
  box.id = 'pet';
  box.hidden = true;
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  const hit = document.createElement('button');
  hit.id = 'hit';
  hit.type = 'button';
  const bubble = document.createElement('aside');
  bubble.hidden = true;
  const popup = document.createElement('div');
  popup.id = 'menu';
  popup.hidden = true;
  box.append(video, hit, bubble);
  shadow.append(sheet, box, popup);
  document.body.append(shell);

  let state;
  let menu;
  let disposed = false;
  let hovering;
  let offset = { x: 0, y: 0 };
  let previousRole;
  let previousMotion;
  let previousHome;
  let drag;
  let currentMode = 'idle';

  function action(command, data = {}) {
    return fetch(new URL('api/command', base), {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ command, ...data }),
    }).then(async (response) => {
      const answer = await response.json();
      if (!response.ok) throw new Error(answer.error);
      return refresh();
    }).catch((error) => showMessage({ text: error.message, until: Date.now() + 6000 }));
  }

  function play(name, mode = 'idle', next = null) {
    const url = state?.role.clips[name];
    if (!url) return;
    currentMode = mode;
    video.loop = mode === 'drag' || (mode === 'sleep' && !next);
    video.onended = () => {
      if (mode === 'sleep' && next) play(next, 'sleep');
      else idle();
    };
    video.src = new URL(url, base).href;
    void video.play().catch(() => {});
  }

  function idle() {
    if (!state?.role) return;
    const pool = state.role.idle.filter((name) => state.role.clips[name]);
    if (pool.length) play(pool[Math.floor(Math.random() * pool.length)]);
  }

  function move() {
    if (!state?.role) return;
    const [left, top, right, bottom] = state.role.bounds;
    const scale = state.visibleHeight / (bottom - top);
    const width = Math.round(state.frame[0] * scale);
    const height = Math.round(state.frame[1] * scale);
    box.style.width = width + 'px';
    box.style.height = height + 'px';
    box.style.left = Math.min(innerWidth - right * scale, Math.max(-left * scale, innerWidth - right * scale - 40 + offset.x)) + 'px';
    box.style.top = Math.min(innerHeight - bottom * scale, Math.max(-top * scale, innerHeight - bottom * scale - 40 + offset.y)) + 'px';
    hit.style.left = Math.round(left * scale) + 'px';
    hit.style.top = Math.round(top * scale) + 'px';
    hit.style.width = Math.round((right - left) * scale) + 'px';
    hit.style.height = Math.round((bottom - top) * scale) + 'px';
    hit.setAttribute('aria-label', state.role.name);
    hit.title = state.role.name;
  }

  function showMessage(info) {
    if (!info || info.until < Date.now()) { bubble.hidden = true; return; }
    bubble.textContent = info.text;
    if (info.image) {
      const img = document.createElement('img');
      img.alt = '';
      img.src = new URL(info.image.replace(/^\//, ''), base).href;
      bubble.append(img);
    }
    bubble.hidden = false;
  }

  async function refresh() {
    if (disposed) return;
    const next = await fetch(new URL('api/state', base), { cache: 'no-store' }).then((r) => r.json());
    if (disposed || !next.role) return;
    state = next;
    const visible = state.display === 'web' || state.display === 'both';
    if (!visible) {
      box.hidden = true;
      popup.hidden = true;
      video.pause();
      previousRole = null;
      return;
    }
    if (previousHome !== state.homeRevision) {
      previousHome = state.homeRevision;
      offset = { x: 0, y: 0 };
    }
    box.hidden = false;
    move();
    if (previousRole !== state.role.id) {
      previousRole = state.role.id;
      previousMotion = null;
      if (state.role.idle[0]) play(state.role.idle[0]);
    }
    if (state.motion && previousMotion !== state.motion.seq && !drag?.moving) {
      previousMotion = state.motion.seq;
      play(state.motion.action, state.motion.mode, state.motion.next);
    }
    showMessage(state.bubble);
  }

  function panel(type) {
    const url = new URL('panel.html', base);
    url.searchParams.set('type', type);
    window.open(url.href, '_blank', 'noopener,noreferrer');
  }
  function button(parent, label, run, enabled = true) {
    const node = document.createElement('button');
    node.type = 'button';
    node.textContent = label;
    node.disabled = !enabled;
    node.addEventListener('click', () => { close(); run(); });
    parent.append(node);
  }
  function group(parent, label) {
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = label;
    details.append(summary);
    parent.append(details);
    return details;
  }
  function clips(parent, items, mode = 'manual') {
    for (const { label, action: name } of items) {
      const exists = Object.hasOwn(state.role.clips, name);
      button(parent, label + (exists ? '' : '（待补素材）'), () => void action('play', { action: name, mode }), exists);
    }
  }
  function close() { popup.hidden = true; }

  hit.addEventListener('contextmenu', async (event) => {
    event.preventDefault();
    if (!state) return;
    try { menu ??= await fetch(new URL('menu-schema.json', base)).then((r) => r.json()); }
    catch { return; }
    popup.replaceChildren();
    button(popup, '打开软件', () => void action('open'));
    button(popup, '查看余额', () => void action('balance'));
    button(popup, '查询天气', () => panel('weather'));
    button(popup, '碎碎念', () => void action('whisper'));
    button(popup, '对话', () => panel('chat'));
    button(group(popup, '配图'), '当前角色立绘', () => void action('whisper', { image: true }));
    button(popup, state.sleeping ? '起来' : '睡觉', () => void action(state.sleeping ? 'wake' : 'sleep'));
    const switcher = group(popup, '切换角色');
    for (const role of state.characters) button(switcher, role.name, () => void action('choose', { id: role.id }));
    clips(group(popup, '彩蛋'), menu.extras);
    const tree = group(popup, '动作');
    for (const item of menu.groups) clips(group(tree, item.label), item.items, item.label === '移动' ? 'move' : 'manual');
    clips(group(popup, '播放动作'), Object.keys(state.role.clips).map((name) => ({ label: name, action: name })));
    const devices = group(popup, '显示位置');
    for (const [value, label] of Object.entries(menu.display)) {
      button(devices, label + (state.display === value ? ' ✓' : ''), () => void action('display', { value }));
    }
    button(popup, '重载配置', () => void action('reload').then(() => { previousRole = null; return refresh(); }));
    button(popup, '回到初始位置', () => void action('home'));
    const more = group(popup, '更多');
    for (const { label } of menu.thirdParty) button(more, label + '（玩法素材待补）', () => {}, false);
    for (const { owner, label, target } of state.extensions) {
      if (target !== 'desktop') button(more, label, () => void action('menu-click', { owner, label }));
    }
    button(popup, '打开角色图鉴', () => window.open(base.href, '_blank', 'noopener,noreferrer'));
    popup.style.left = Math.max(0, Math.min(event.clientX, innerWidth - 244)) + 'px';
    popup.style.top = Math.max(0, Math.min(event.clientY, innerHeight - 335)) + 'px';
    popup.hidden = false;
  });

  hit.addEventListener('pointerdown', (event) => {
    hovering = true;
    if (event.button !== 0 || !state) return;
    if (state.sleeping) { void action('wake'); return; }
    drag = { x: event.clientX, y: event.clientY, from: { ...offset }, moving: false };
    hit.setPointerCapture(event.pointerId);
  });
  hit.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.moving && Math.hypot(dx, dy) >= 5) {
      drag.moving = true;
      play(state.role.drag[0], 'drag');
    }
    if (!drag.moving) return;
    offset = { x: drag.from.x + dx, y: drag.from.y + dy };
    move();
  });
  function release(event) {
    if (!drag) return;
    const moved = drag.moving;
    drag = null;
    if (moved && currentMode === 'drag') idle();
    else if (event.type === 'pointerup') {
      const clicks = state.role.clicks.filter((name) => state.role.clips[name]);
      if (clicks.length) play(clicks[Math.floor(Math.random() * clicks.length)], 'click');
    }
  }
  hit.addEventListener('pointerup', release);
  hit.addEventListener('pointercancel', release);
  hit.addEventListener('lostpointercapture', release);
  hit.addEventListener('pointerenter', () => { hovering = true; });
  hit.addEventListener('pointerleave', () => { hovering = false; });
  const outside = (event) => { if (!event.composedPath().includes(shell)) close(); };
  const key = (event) => {
    if (event.key === 'Escape') close();
    if (!hovering || !state || event.repeat || event.ctrlKey || event.altKey || event.metaKey ||
      event.target?.matches?.('input, textarea, [contenteditable=true]')) return;
    const shortcuts = { t: () => panel('chat'),
      s: () => void action(state.sleeping ? 'wake' : 'sleep') };
    shortcuts[event.key.toLowerCase()]?.();
  };
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', key, true);
  window.addEventListener('resize', move);
  const update = () => void refresh().catch(() => {});
  const timer = setInterval(update, 900);
  update();
  return () => {
    disposed = true;
    clearInterval(timer);
    video.pause();
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', key, true);
    window.removeEventListener('resize', move);
    shell.remove();
  };
}
