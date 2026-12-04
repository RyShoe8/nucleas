const api = window.nucleasBar;
const bar = document.querySelector('#bar');
const HINT_DELAY = 1000;
let hintTimer, holdTimer, held = false, drag = false, movePending = false, askPointer;
const call = (name, value) => api.action(name, value).catch(error => api.hint({ text: error.message.replace(/^Error invoking remote method[^:]*: /, ''), error: true }));
function hideHint() { clearTimeout(hintTimer); void api.hint(null); }
function wire(button, left, right) {
  button.addEventListener('click', () => { hideHint(); left(); });
  button.addEventListener('contextmenu', event => { event.preventDefault(); hideHint(); if (right) right(); });
  // Show the hint about as fast as a normal tooltip; a longer wait read as "no tooltip at all".
  const showHint = () => { clearTimeout(hintTimer); hintTimer = setTimeout(() => api.hint({ text: button.dataset.hint }), HINT_DELAY); };
  button.addEventListener('pointerenter', showHint);
  button.addEventListener('pointerleave', hideHint);
  button.addEventListener('focus', showHint);
  button.addEventListener('blur', hideHint);
}
wire(document.querySelector('#attention'), () => call('attention'));
wire(document.querySelector('#office'), () => call('office'));
const comms = document.querySelector('#comms');
wire(comms, () => call('comms'), () => {
  const rect = comms.getBoundingClientRect();
  // Menu.popup uses window-content coordinates, not desktop/screen coordinates.
  call('tools', { x: Math.round(rect.left), y: Math.round(rect.bottom + 4) });
});
const ask = document.querySelector('#ask');
wire(ask, () => call('ask'));
ask.addEventListener('pointerdown', event => {
  if (event.button !== 2) return;
  event.preventDefault(); hideHint(); held = false; askPointer = event.pointerId; ask.setPointerCapture(event.pointerId); ask.classList.add('holding');
  holdTimer = setTimeout(() => { held = true; ask.classList.remove('holding'); call('wake'); }, 700);
});
ask.addEventListener('pointerup', event => {
  if (event.pointerId !== askPointer) return;
  clearTimeout(holdTimer); ask.classList.remove('holding'); askPointer = undefined;
  if (!held) call('voice');
});
function cancel() { clearTimeout(holdTimer); ask.classList.remove('holding'); askPointer = undefined; if (drag) { drag = false; bar.classList.remove('dragging'); void api.drag('end'); } hideHint(); }
ask.addEventListener('pointercancel', cancel);
window.addEventListener('blur', cancel);
bar.addEventListener('pointerdown', event => {
  if (event.button !== 0 || event.target.closest('button')) return;
  event.preventDefault(); hideHint(); drag = true; bar.classList.add('dragging'); bar.setPointerCapture(event.pointerId);
  void api.drag(event.target.closest('[data-handle]') ? 'rotate' : 'start');
});
bar.addEventListener('pointermove', () => { if (drag && !movePending) { movePending = true; requestAnimationFrame(() => { movePending = false; if (drag) void api.drag('move'); }); } });
bar.addEventListener('pointerup', () => { if (drag) { drag = false; bar.classList.remove('dragging'); void api.drag('end'); } });
bar.addEventListener('pointercancel', cancel);
bar.querySelectorAll('[data-handle]').forEach(handle => {
  handle.addEventListener('dblclick', () => { cancel(); call('rotate'); });
  handle.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault(); cancel(); call('rotate');
  });
});
window.addEventListener('contextmenu', event => event.preventDefault());
let windowSignature = '';
// Rotation: the bar folds into the grabbed end, then unfolds along the new axis while each
// bubble spins a quarter turn into place. It all stays inside the new window bounds, so nothing clips.
const motion = matchMedia('(prefers-reduced-motion: reduce)');
let lastVertical;
function rotate(vertical) {
  const items = [...bar.querySelectorAll(':scope > .handle, #bubbles > button, #minimized > button')];
  const pivot = items[0].getBoundingClientRect(), px = pivot.left + pivot.width / 2, py = pivot.top + pivot.height / 2;
  const turn = vertical ? 90 : -90;
  bar.querySelector('.track').animate([
    { transform: vertical ? 'scale(1, .3)' : 'scale(.3, 1)' },
    { transform: 'none' },
  ], { duration: 360, easing: 'cubic-bezier(.2,.9,.25,1.06)' });
  items.forEach((item, index) => {
    const rect = item.getBoundingClientRect(), dx = px - (rect.left + rect.width / 2), dy = py - (rect.top + rect.height / 2);
    item.animate([
      { transform: `translate(${dx}px, ${dy}px) rotate(${-turn}deg) scale(.5)`, opacity: 0 },
      { opacity: 1, offset: .35 },
      { transform: 'none', opacity: 1 },
    ], { duration: 380, delay: index * 28, easing: 'cubic-bezier(.2,.9,.25,1.12)', fill: 'backwards' });
  });
}
function render(state) {
  bar.classList.toggle('vertical', state.vertical);
  if (lastVertical !== undefined && lastVertical !== state.vertical && !motion.matches) rotate(state.vertical);
  lastVertical = state.vertical;
  const count = document.querySelector('#count'); count.hidden = !state.attention.count; count.textContent = state.attention.count > 99 ? '99+' : state.attention.count;
  document.querySelector('#attention').setAttribute('aria-label', `Needs you · ${state.attention.count} requests`);
  document.querySelector('#recording').hidden = !state.recording;
  document.querySelector('#wake').hidden = !state.wake.enabled;
  const voice = state.voice || 'idle';
  ask.dataset.voice = voice;
  const voiceLabel = { starting: ' · starting to listen', listening: ' · listening', processing: ' · working on it', confirming: ' · waiting for your confirmation' }[voice] || '';
  ask.setAttribute('aria-label', `Ask Nucleas${voiceLabel} · wake word ${state.wake.enabled ? state.wake.armed ? 'listening' : 'paused' : 'off'}`);
  const signature = JSON.stringify(state.windows);
  if (windowSignature === signature) return;
  windowSignature = signature;
  document.querySelector('#minimized').replaceChildren(...state.windows.map(entry => {
    const button = document.createElement('button'); button.textContent = entry.title.split(/\s+/).map(word => word[0]).slice(0, 2).join('').toUpperCase();
    button.setAttribute('aria-label', entry.title); button.dataset.hint = `${entry.title} · Click to restore · Right-click to close`;
    wire(button, () => call('restore', entry.key), () => call('close', entry.key)); return button;
  }));
}
api.onState(render); api.state().then(render);
