const api = window.nucleasBar;
const bar = document.querySelector('#bar');
const hints = createBarHints(value => { void api.hint(value).catch(() => {}); });
let holdTimer, held = false, drag = false, movePending = false, askPointer;
const call = (name, value) => api.action(name, value).catch(error => api.hint({ text: error.message.replace(/^Error invoking remote method[^:]*: /, ''), error: true }));
function hideHint() { hints.hide(); }
function wire(button, left, right) {
  button.addEventListener('click', () => { hideHint(); left(); });
  button.addEventListener('contextmenu', event => { event.preventDefault(); hideHint(); if (right) right(); });
  hints.bind(button);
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
bar.addEventListener('pointerleave', hideHint);
document.addEventListener('visibilitychange', () => { if (document.hidden) hideHint(); });
bar.addEventListener('pointerdown', event => {
  if (event.button !== 0 || event.target.closest('button')) return;
  event.preventDefault(); hideHint(); drag = true; bar.classList.add('dragging'); bar.setPointerCapture(event.pointerId);
  void api.drag('start');
});
bar.addEventListener('pointermove', () => { if (drag && !movePending) { movePending = true; requestAnimationFrame(() => { movePending = false; if (drag) void api.drag('move'); }); } });
bar.addEventListener('pointerup', () => { if (drag) { drag = false; bar.classList.remove('dragging'); void api.drag('end'); } });
bar.addEventListener('pointercancel', cancel);
window.addEventListener('contextmenu', event => event.preventDefault());
let windowSignature = '';
// A short fold, then a staggered spring unfolds the bubbles on the new axis.
// Only transforms/opacity animate; no permanent animation loop or expanded hitbox.
const motion = matchMedia('(prefers-reduced-motion: reduce)');
let lastVertical, turning = false, transitionAnimations = [];
const orientationButton = document.querySelector('#orientation');
wire(orientationButton, async () => {
  if (turning) return;
  turning = true;
  orientationButton.disabled = true;
  const bubbles = document.querySelector('#bubbles');
  const vertical = bar.classList.contains('vertical');
  let fold;
  if (!motion.matches) {
    bubbles.style.transformOrigin = vertical ? 'center top' : 'left center';
    fold = bubbles.animate([
      {transform: 'none', opacity: 1},
      {transform: vertical ? 'scaleY(.06) scaleX(.85)' : 'scaleX(.06) scaleY(.85)', opacity: 0},
    ], {duration: 190, easing: 'cubic-bezier(.55,0,.85,.4)', fill: 'forwards'});
    await fold.finished.catch(() => {});
  }
  await call('rotate');
  fold?.cancel();
  setTimeout(() => {turning = false; orientationButton.disabled = false;}, motion.matches ? 0 : 700);
});
function rotate(vertical) {
  hideHint();
  transitionAnimations.forEach(animation => animation.cancel());
  transitionAnimations = [];
  const animate = (element, frames, options) => { const animation = element.animate(frames, options); transitionAnimations.push(animation); };
  const items = [...bar.querySelectorAll('#bubbles > button, #minimized > button')];
  const pivot = orientationButton.getBoundingClientRect(), px = pivot.left + pivot.width / 2, py = pivot.top + pivot.height / 2;
  const track = bar.querySelector('.track');
  track.style.transformOrigin = vertical ? 'center 13px' : '13px center';
  animate(track, [
    {transform: vertical ? 'scaleY(.12)' : 'scaleX(.12)', filter:'brightness(1.65)'},
    {transform: vertical ? 'scaleY(1.015)' : 'scaleX(1.015)', filter:'brightness(1.15)', offset:.74},
    {transform:'none',filter:'brightness(1)'},
  ],{duration:600,easing:'cubic-bezier(.16,1,.3,1)'});
  animate(orientationButton.querySelector('svg'), [{transform:'rotate(0deg)'},{transform:`rotate(${vertical ? 180 : -180}deg)`}],{duration:620,easing:'cubic-bezier(.16,1,.3,1)'});
  items.forEach((item,index)=>{
    const rect=item.getBoundingClientRect(),dx=px-(rect.left+rect.width/2),dy=py-(rect.top+rect.height/2);
    animate(item, [
      {transform:`translate(${dx}px,${dy}px) scale(.35) rotate(${vertical ? -35 : 35}deg)`,opacity:0},
      {opacity:1,offset:.22},
      {transform:'scale(1.08)',opacity:1,offset:.78},
      {transform:'none',opacity:1},
    ],{duration:500,delay:Math.min(index,8)*24,easing:'cubic-bezier(.2,.85,.3,1)',fill:'backwards'});
  });
}
function render(state) {
  bar.classList.toggle('vertical', state.vertical);
  orientationButton.setAttribute('aria-label', `Switch to ${state.vertical ? 'horizontal' : 'vertical'} bar`);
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
api.onChime(() => { void import('./attention-chime.mjs').then(m => m.playChime()).catch(() => {}); });
api.onState(render); api.state().then(render);
