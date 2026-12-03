const api = window.nucleasToolsMenu;
const menu = document.getElementById('menu');
const buttons = () => [...menu.querySelectorAll('button')];
api.items().then(({ items, dark }) => {
  document.body.classList.toggle('light', !dark);
  menu.replaceChildren(...items.map(item => {
    if (item.separator) return document.createElement('hr');
    const button = document.createElement('button');
    button.textContent = item.label; button.setAttribute('role', 'menuitem');
    button.onclick = () => { void api.choose(item.index); };
    return button;
  }));
  buttons()[0]?.focus();
}).catch(() => { void api.close(); });
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') { event.preventDefault(); void api.close(); return; }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  event.preventDefault();
  const list = buttons(), at = list.indexOf(document.activeElement);
  const next = event.key === 'ArrowDown' ? at + 1 : at - 1;
  list[(next + list.length) % list.length]?.focus();
});
