import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { apply, inject, name } from '../plugin/index.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const work = join(root, 'work');
mkdirSync(work, { recursive: true });
const home = mkdtempSync(join(work, '_pet-host-'));
const version = JSON.parse(readFileSync(join(root, 'plugin', 'package.json'), 'utf8')).version;
process.env.DSH_HOME = home;
process.env.DSH_PET_AI_NO_DESKTOP = '1';

let route;
let command;
const cleanups = [];
let server;
try {
  assert.equal(name, 'dsh-pet-ai-girls');
  assert.deepEqual(inject, ['webServer', 'commands']);
  apply({
    webServer: { port: 0, register(definition) { route = definition; return () => {}; } },
    commands: { register(definition) { command = definition; return () => {}; } },
    effect(run) { cleanups.push(run()); },
  });
  assert.equal(route.path, '/' + name);
  assert.equal(command.name, 'petgirl');
  assert.equal(existsSync(join(home, 'dsh-pet')), false, 'independent installation must not create upstream data');

  const state = () => JSON.parse(readFileSync(join(home, name, 'state.json'), 'utf8'));
  assert.equal(state().active, 'deepseek');
  assert.equal(command.handler({ rawInput: 'Qwen 娘' }).kind, 'success');
  assert.equal(state().active, 'qwen');

  server = createServer(route.handler);
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  const base = 'http://127.0.0.1:' + server.address().port + '/' + name;
  const health = await (await fetch(base + '/health')).json();
  assert.equal(health.version, version);
  assert.equal(health.desktop.status, 'disabled');
  assert.equal(health.characters.length, 8);
  assert.equal(health.animationCount, 17);
  assert.equal(health.active.id, 'qwen');
  assert.equal((await (await fetch(base + '/api/state')).json()).visibleHeight, 156);
  assert.equal((await fetch(base + '/api/panel?type=chat')).status, 200);
  assert.equal((await fetch(base + '/api/panel?type=todo')).status, 404);
  assert.equal((await fetch(base + '/api/command', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ command: 'todos', op: 'list' }),
  })).status, 400);

  const switchTo = (id, headers = {}) => fetch(base + '/api/switch', {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ id }),
  });
  assert.equal((await switchTo('missing')).status, 400);
  assert.equal((await switchTo('deepseek', { origin: 'https://example.org' })).status, 403);
  assert.equal(state().active, 'qwen');
  assert.equal((await (await switchTo('deepseek')).json()).active.id, 'deepseek');
  assert.equal(state().active, 'deepseek');
  assert.equal((await (await fetch(base + '/api/current')).json()).active.id, 'deepseek');
  assert.equal((await (await fetch(base + '/health')).json()).animationCount, 34);
  const { role } = await (await fetch(base + '/api/state')).json();
  const menu = JSON.parse(readFileSync(join(root, 'plugin', 'visual', 'menu-schema.json'), 'utf8'));
  for (const group of menu.groups.filter(({ label }) => ['点击回应', '小动作'].includes(label))) {
    for (const { action } of group.items) {
      assert.ok(role.clips[action], action);
      const response = await fetch(new URL(role.clips[action], base), { method: 'HEAD' });
      assert.equal(response.headers.get('content-type'), 'video/webm', action);
    }
  }
  assert.ok(role.clicks.includes('点击回应-傲娇生气'));
  assert.ok(role.clicks.includes('点击回应-挠痒咯咯笑'));
  const play = await fetch(base + '/api/command', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ command: 'play', action: '摇扇纳凉' }),
  });
  assert.equal(play.status, 200);
  assert.equal((await (await fetch(base + '/api/state')).json()).motion.action, '摇扇纳凉');

  assert.equal((await fetch(base + '/')).status, 200);
  assert.equal((await fetch(base + '/portraits/thumbs/deepseek.webp')).headers.get('content-type'), 'image/webp');
  assert.equal((await fetch(base + '/..%2fpackage.json')).status, 404);
  assert.equal((await fetch(base + '/missing.webp')).status, 404);
  assert.equal((await fetch(base + '/health', { method: 'HEAD' })).status, 200);
  console.log('PASS: independent startup, 8 roles, command and HTTP switching, persisted selection, and gallery routes');
} finally {
  for (const cleanup of cleanups.reverse()) cleanup?.();
  if (server) await new Promise((closed) => server.close(closed));
  if (dirname(home) === work && basename(home).startsWith('_pet-host-')) {
    rmSync(home, { recursive: true, force: true });
  }
}
