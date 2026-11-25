const type = new URL(location.href).searchParams.get('type') === 'chat' ? 'chat' : 'weather';
const paths = {
  chat: { title: '与桌宠对话', prompt: '想对她说什么？', submit: '发送' },
  weather: { title: '查询天气', prompt: '输入城市名', submit: '查询' },
};
const chosen = paths[type];
const items = document.querySelector('#items');
const message = document.querySelector('#message');
const text = document.querySelector('#text');
const submit = document.querySelector('#submit');
document.querySelector('#title').textContent = chosen.title;
document.querySelector('#prompt').textContent = chosen.prompt;
submit.textContent = chosen.submit;
if (type === 'chat') text.maxLength = 4000;

async function query(path, body) {
  const response = await fetch(path, body ? {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  } : { cache: 'no-store' });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '桌宠操作失败。');
  return data;
}

function add(parent, tag, content) {
  const node = document.createElement(tag);
  node.textContent = content;
  parent.append(node);
  return node;
}

function render(data) {
  items.replaceChildren();
  if (type === 'chat') {
    for (const line of data.messages ?? []) {
      const entry = add(items, 'article', '');
      add(entry, 'small', line.speaker === 'user' ? '我' : (data.name || '桌宠'));
      add(entry, 'p', line.text);
      if (line.speaker === 'assistant' && 'speechSynthesis' in window) {
        add(entry, 'button', '朗读').onclick = () => {
          const speech = new SpeechSynthesisUtterance(line.text);
          speech.lang = 'zh-CN';
          window.speechSynthesis.speak(speech);
        };
      }
    }
    items.scrollTop = items.scrollHeight;
  } else if (data.text) {
    add(items, 'article', data.text);
  }
}

document.querySelector('#form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submit.disabled) return;
  submit.disabled = true;
  message.textContent = type === 'chat' ? '桌宠正在想怎么回答…' : '处理中…';
  try {
    const input = type === 'chat'
      ? { command: 'chat', text: text.value }
      : { command: 'weather', city: text.value };
    const data = await query('api/command', input);
    render(data);
    message.textContent = '';
    if (type === 'chat') text.value = '';
  } catch (error) { message.textContent = error.message; }
  finally { submit.disabled = false; text.focus(); }
});

if (type === 'chat') {
  void query('api/panel?type=chat').then(render).catch((error) => { message.textContent = error.message; });
}
