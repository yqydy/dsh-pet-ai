import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export function readData(file, fallback) {
  try { return JSON.parse(readFileSync(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT' || error instanceof SyntaxError) return fallback; throw error; }
}

export function writeData(file, data) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, JSON.stringify(data) + '\n', { encoding: 'utf8', flag: 'wx' });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

const service = (ctx, name) => ctx.get?.(name, false) ?? ctx[name];

async function fetchData(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error('查询失败（HTTP ' + response.status + '）');
  return response.json();
}

function modelFor(ctx) {
  return service(ctx, 'agentDefaultModel')?.currentSelection?.() ?? {};
}

async function bearer(ctx, ref) {
  const { credentialRef } = await import('@deepseek-ai/dsh-credentials');
  const key = (await service(ctx, 'credentials')?.resolve?.(credentialRef(ref)))?.value;
  if (!key) throw new Error('请先在 DeepSeek Harness 配置当前服务商的 API Key。');
  return { headers: { Authorization: 'Bearer ' + key } };
}

async function balance(ctx, version) {
  const { provider } = modelFor(ctx);
  if (provider === 'deepseek-account' || !provider) {
    const account = service(ctx, 'deepseekAccount');
    if (!account) throw new Error('请先在 DeepSeek Harness 登录账号。');
    const snapshot = await account.getBalance({
      version, locale: 'zh-CN', timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
    });
    const rows = [...(snapshot?.value ?? []), ...(snapshot?.bonusWallets ?? [])];
    if (snapshot?.status !== 'ready' || !rows.length) throw new Error('当前账号没有可展示的充值或赠金余额。');
    const currencies = new Map();
    for (const row of rows) {
      const amount = Number(row.balance);
      if (Number.isFinite(amount) && row.currency) currencies.set(row.currency, (currencies.get(row.currency) ?? 0) + amount);
    }
    if (!currencies.size) throw new Error('余额服务没有返回有效金额。');
    return [...currencies].map(([currency, amount]) => currency + ' ' + amount.toFixed(2)).join(' · ');
  }
  if (provider === 'deepseek-official') {
    const data = await fetchData('https://api.deepseek.com/user/balance', await bearer(ctx, 'DEEPSEEK_API_KEY'));
    const rows = (data.balance_infos ?? []).filter((row) => row.currency && row.total_balance != null);
    if (!rows.length) throw new Error('余额服务没有返回有效金额。');
    return rows.map((row) => row.currency + ' ' + row.total_balance).join(' · ');
  }
  if (provider === 'opencode-go') {
    const data = await fetchData('https://opencode.ai/zen/go/v1/usage', await bearer(ctx, 'OPENCODE_GO_API_KEY'));
    const rows = [['5 小时', 'rolling'], ['本周', 'weekly'], ['本月', 'monthly']];
    const usage = rows.map(([label, key]) => {
      const percent = data.usage?.[key]?.percent;
      if (percent == null || !Number.isFinite(Number(percent))) throw new Error('额度服务未返回完整的窗口数据。');
      return label + '已用 ' + Number(percent).toFixed(1) + '%';
    });
    return usage.join(' · ');
  }
  if (provider === 'commandcode') {
    const options = await bearer(ctx, 'COMMANDCODE_API_KEY');
    const base = 'https://api.commandcode.ai';
    const account = await fetchData(base + '/alpha/whoami?limits=1', options);
    const query = account.org?.id ? '?' + new URLSearchParams({ orgId: account.org.id }) : '';
    const [balance, usage] = await Promise.all([
      fetchData(base + '/alpha/billing/credits' + query, options),
      fetchData(base + '/alpha/usage/summary' + query, options),
    ]);
    const credits = balance.credits ?? {};
    const valid = [credits.monthlyCredits, credits.purchasedCredits, credits.freeCredits]
      .filter((amount) => amount != null && Number.isFinite(Number(amount)));
    if (!valid.length || usage.totalCost == null || !Number.isFinite(Number(usage.totalCost))) {
      throw new Error('额度服务未返回完整的数据。');
    }
    const remaining = valid.reduce((sum, amount) => sum + Math.max(0, Number(amount)), 0);
    return '本期已用 $' + Number(usage.totalCost).toFixed(2) + ' · 剩余额度 $' + remaining.toFixed(2);
  }
  throw new Error('当前模型服务商未接入余额查询：' + provider);
}

const weatherTypes = {
  0: '晴', 1: '大部晴朗', 2: '局部多云', 3: '阴', 45: '雾', 48: '雾凇',
  51: '毛毛雨', 53: '毛毛雨', 55: '毛毛雨', 61: '小雨', 63: '中雨', 65: '大雨',
  71: '小雪', 73: '中雪', 75: '大雪', 80: '阵雨', 81: '阵雨', 82: '强阵雨', 95: '雷雨',
};
async function weather(city) {
  let location;
  if (city) {
    const data = await fetchData('https://geocoding-api.open-meteo.com/v1/search?' + new URLSearchParams({
      name: city, count: '1', language: 'zh',
    }));
    location = data.results?.[0];
  } else {
    const estimated = await fetchData('https://ipapi.co/json/');
    location = { name: estimated.city, latitude: estimated.latitude, longitude: estimated.longitude };
  }
  if (!location || !Number.isFinite(location.latitude) || !Number.isFinite(location.longitude)) {
    throw new Error('未能定位城市，请输入城市名后再查询。');
  }
  const data = await fetchData('https://api.open-meteo.com/v1/forecast?' + new URLSearchParams({
    latitude: location.latitude, longitude: location.longitude,
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code',
  }));
  const current = data.current;
  if (!current || !Number.isFinite(current.temperature_2m)) throw new Error('暂时查不到这个城市的天气。');
  return (location.name || city || '当前地区') + (city ? '' : '（估计）') + ' · ' +
    (weatherTypes[current.weather_code] ?? '当前天气') + ' ' + current.temperature_2m +
    '°C，体感 ' + current.apparent_temperature + '°C，湿度 ' + current.relative_humidity_2m +
    '%，风速 ' + current.wind_speed_10m + ' km/h';
}

async function askModel(ctx, role, prompt, history) {
  const { provider, model } = modelFor(ctx);
  const llm = service(ctx, 'llm');
  if (!provider || !model || !llm?.stream) throw new Error('请先在 DeepSeek Harness 选择一个可用模型。');
  const { BlockAssembler, createUserMessage, createAssistantMessage } = await import('@deepseek-ai/dsh-llm');
  const user = (text) => createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } });
  const assistant = (text) => createAssistantMessage({
    content: [{ type: 'text', text }], source: { provider, model },
  });
  const messages = history.slice(-2 * role.memoryRounds).map(({ speaker, text }) =>
    speaker === 'user' ? user(text) : assistant(text));
  const assembler = new BlockAssembler();
  for await (const chunk of llm.stream({
    provider, model, sessionId: 'dsh-pet-ai-girls-' + role.id,
    system: role.persona || '你是桌宠' + role.name + '，请用自然的简短中文回应。',
    messages: [...messages, user(prompt)], temperature: 1, signal: AbortSignal.timeout(60000),
  })) assembler.push(chunk);
  const text = assembler.blocks().filter((block) => block.type === 'text').map((block) => block.text).join('').trim();
  if (!text) throw new Error('模型没有返回文字。');
  return text;
}

export function createHostTools({ ctx, stateDir, version, show }) {
  const chatFile = join(stateDir, 'chat.json');
  const runningChats = new Set();

  function history(role) {
    return readData(chatFile, {})[role.id] ?? [];
  }

  async function chat(role, body) {
    const prompt = String(body.text ?? '').trim().slice(0, 4000);
    if (!prompt) throw new Error('请输入要和桌宠说的话。');
    if (runningChats.has(role.id)) throw new Error('这位角色正在回复，请稍等。');
    runningChats.add(role.id);
    try {
      const previous = history(role);
      const text = await askModel(ctx, role, prompt, role.memoryRounds ? previous : []);
      const latest = readData(chatFile, {});
      latest[role.id] = [...previous, { speaker: 'user', text: prompt }, { speaker: 'assistant', text }].slice(-100);
      writeData(chatFile, latest);
      show(text, { whisper: true });
      return { text, messages: latest[role.id] };
    } finally {
      runningChats.delete(role.id);
    }
  }

  return {
    history, chat,
    async whisper(role, image) {
      const text = await askModel(ctx, role, '用角色的口吻自然地碎碎念一句，不超过 30 字。', []);
      show(text, { whisper: true, image });
      return { text, image };
    },
    async weather(city) {
      const text = await weather(String(city ?? '').trim().slice(0, 80));
      show(text);
      return { text };
    },
    async balance() {
      const text = await balance(ctx, version);
      show(text);
      return { text };
    },
  };
}
