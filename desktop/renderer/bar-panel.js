let current;
window.nucleasBar.onState(value => {
  current = value;
  document.querySelector('#title').textContent = value.title || '';
  document.querySelector('#detail').textContent = value.text || '';
});
document.querySelector('#content').onclick = () => { if (current?.id) void window.nucleasBar.action('notification', current.id); else void window.nucleasBar.hint(null); };
