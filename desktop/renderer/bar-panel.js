let current;
window.nucleasBar.onState(value => {
  current = value;
  const parts = !value.title && !value.id ? (value.text || '').split(' · ') : [];
  document.querySelector('#title').textContent = value.title || (parts.length > 1 ? parts.shift() : '');
  const detail = document.querySelector('#detail');
  detail.replaceChildren();
  document.querySelector('#content').dataset.notification = String(Boolean(value.id));
  for (const text of parts.length ? parts : [value.text || '']) {
    const row = document.createElement('span'); row.className = 'gesture';
    const match = /^(Hold right-click|Right-click|Left-click|Click)\s+(.*)$/i.exec(text);
    if (match) { const key = document.createElement('b'); key.textContent = match[1]; row.append(key, document.createTextNode(match[2])); }
    else row.textContent = text;
    detail.append(row);
  }
});
document.querySelector('#content').onclick = () => { if (current?.id) void window.nucleasBar.action('notification', current.id); else void window.nucleasBar.hint(null); };
