/* Shared timer ownership prevents a stale hover/focus callback resurrecting a tooltip. */
function createBarHints(send, delay = 3000, clock = {setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: id => clearTimeout(id)}) {
  let timer, owner, generation = 0;
  const hide = () => { generation++; clock.clearTimeout(timer); timer = undefined; owner = undefined; send(null); };
  const schedule = (button, selector) => {
    if (owner === button) return;
    hide(); owner = button;
    const version = generation;
    timer = clock.setTimeout(() => {
      if (generation !== version || owner !== button || !button.isConnected || !button.matches(selector) || button.disabled) return;
      send({text: button.dataset.hint});
    }, delay);
  };
  return {hide, bind(button) {
    // Actual movement, rather than pointerenter: native resizing can place a button under a stationary cursor.
    button.addEventListener('pointermove', event => { if (!event.buttons && (event.movementX || event.movementY)) schedule(button, ':hover'); });
    button.addEventListener('focus', () => { if (button.matches(':focus-visible')) schedule(button, ':focus-visible'); });
    for (const event of ['pointerleave','pointerdown','blur']) button.addEventListener(event, hide);
  }};
}
if (typeof module !== 'undefined') module.exports = {createBarHints};
