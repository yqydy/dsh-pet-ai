const videos = [...document.querySelectorAll('video')];
let role;
let front;
let serial = 0;
let mode;
let requested;
let gesture;
let bubbleTimer;

function pick(values) {
  return values[Math.floor(Math.random() * values.length)];
}

function nextIdle() {
  const weighted = [
    { weight: role.animationWeights.idle, actions: role.idle },
    { weight: role.animationWeights.turn, actions: role.turn },
    ...role.categories,
  ].filter((item) => item.weight > 0 && item.actions.length);
  let remaining = Math.random() * weighted.reduce((total, item) => total + item.weight, 0);
  for (const item of weighted) {
    remaining -= item.weight;
    if (remaining < 0) return pick(item.actions);
  }
  return role.idle[0];
}

function play(action, playbackMode = 'idle', next = null) {
  if (!role?.clips[action]) return;
  const id = role.id;
  const revision = ++serial;
  mode = playbackMode;
  requested = action;
  const video = videos.find((candidate) => candidate !== front);
  video.loop = playbackMode === 'drag' || (playbackMode === 'sleep' && !next);
  const notify = (status) => window.pet.playback({ id, action, status, mode: playbackMode, duration: video.duration });
  const fail = () => {
    if (serial !== revision) return;
    notify('error');
    if (action !== role.idle[0]) play(role.idle[0]);
  };
  video.onerror = fail;
  video.onloadeddata = () => {
    if (serial !== revision) return;
    void video.play().then(() => {
      if (serial !== revision) return;
      if (front) {
        front.classList.remove('active');
        front.pause();
      }
      front = video;
      video.classList.add('active');
      notify('playing');
    }).catch(fail);
  };
  video.onended = () => {
    if (serial !== revision) return;
    notify('ended');
    if (playbackMode === 'sleep' && next) play(next, 'sleep');
    else play(nextIdle());
  };
  video.src = role.clips[action];
  video.load();
}

function select(next) {
  gesture = null;
  role = next;
  play(next.idle[0]);
}

window.pet.onRole(select);
window.pet.onPlay(({ action, mode: intent, next }) => {
  if (mode === 'drag' || (intent === 'work' && mode === 'work' && requested === action)) return;
  play(action, intent, next);
});
window.pet.onBubble(({ text, image, until }) => {
  const bubble = document.getElementById('bubble');
  const picture = bubble.querySelector('img');
  bubble.querySelector('span').textContent = text;
  picture.hidden = !image;
  if (image) picture.src = image;
  bubble.hidden = false;
  clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(() => { bubble.hidden = true; }, Math.max(0, until - Date.now()));
});
void window.pet.initial().then((next) => { if (next && !role) select(next); });

document.addEventListener('pointerdown', (event) => {
  if (!role || event.button !== 0) return;
  if (mode === 'sleep') { window.pet.wake(); return; }
  gesture = { x: event.screenX, y: event.screenY, dragging: false };
  document.body.setPointerCapture(event.pointerId);
  window.pet.drag('start');
});
document.addEventListener('pointermove', (event) => {
  if (!gesture) return;
  if (!gesture.dragging && Math.hypot(event.screenX - gesture.x, event.screenY - gesture.y) >= 5) {
    gesture.dragging = true;
    play(pick(role.drag), 'drag');
  }
  if (gesture.dragging) window.pet.drag('move');
});
function release(event) {
  if (!gesture) return;
  const wasDragging = gesture.dragging;
  gesture = null;
  window.pet.drag('stop');
  if (wasDragging) play(role.idle[0]);
  else if (event.type === 'pointerup') play(pick(role.clicks), 'click');
}
document.addEventListener('pointerup', release);
document.addEventListener('pointercancel', release);
document.addEventListener('lostpointercapture', release);
document.addEventListener('contextmenu', (event) => {
  event.preventDefault();
  window.pet.menu();
});
