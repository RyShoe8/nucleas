const api = window.nucleasAttention, $ = id => document.getElementById(id);
let last;
const fail = message => { $('error').textContent = message; $('error').hidden = !message; $('fix-error').hidden = !message; };
const el = (tag, text, cls) => { const node = document.createElement(tag); if (text) node.textContent = text; if (cls) node.className = cls; return node; };
let noticeTimer; const said = message => { clearTimeout(noticeTimer); $('notice').textContent = message; $('notice').hidden = !message; if (message) noticeTimer = setTimeout(() => said(''), 8000); };
/** Answers a request in the popup. Approving an external action takes a second, explicit click. */
function answerFor(item) {
  const box = el('div', '', 'answer'), a = item.answer, who = item.employeeName;
  const send = async (response, done, buttons) => { buttons.forEach(b => b.disabled = true); fail(''); try { await api.answer(item.id, response); said(done); } catch (e) { fail(e?.message?.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') || 'Could not send your answer. Try again.'); buttons.forEach(b => b.disabled = false); } };
  if (a.kind === 'questions') {
    const picked = {}, typed = {}, submit = el('button', `Send to ${who}`, 'primary');
    const refresh = () => { submit.disabled = !a.questions.some(q => picked[q.id] || (typed[q.id] || '').trim()); };
    for (const q of a.questions) {
      const group = el('fieldset'), options = el('div', '', 'options'); group.append(el('legend', q.question));
      if (q.recommended) picked[q.id] = q.recommended;
      for (const o of q.options) {
        const b = el('button', o.label + (q.recommended === o.id ? ' · suggested' : '')); b.type = 'button'; b.setAttribute('role', 'radio'); if (o.detail) b.title = o.detail;
        const mark = () => options.querySelectorAll('button').forEach((x, i) => { const on = q.options[i].id === picked[q.id]; x.setAttribute('aria-checked', String(on)); x.classList.toggle('picked', on); });
        b.onclick = () => { picked[q.id] = picked[q.id] === o.id ? '' : o.id; mark(); refresh(); };
        options.append(b); queueMicrotask(mark);
      }
      options.setAttribute('role', 'radiogroup'); options.setAttribute('aria-label', q.question);
      const input = el('input'); input.placeholder = `Or tell ${who} in your own words`; input.maxLength = 1000; input.setAttribute('aria-label', `Your answer to ${q.question}`);
      input.oninput = () => { typed[q.id] = input.value; refresh(); };
      group.append(options, input); box.append(group);
    }
    submit.onclick = () => { const answers = {}; for (const q of a.questions) { const text = (typed[q.id] || '').trim(); if (picked[q.id] || text) answers[q.id] = { ...(picked[q.id] ? { option: picked[q.id] } : {}), ...(text ? { text } : {}) }; }
      void send({ kind: 'questions', answers }, `${who} has your answer and is updating the plan.`, [...box.querySelectorAll('button,input')]); };
    refresh(); box.append(submit);
  } else if (a.kind === 'decide') {
    const row = el('div', '', 'row'), approve = el('button', a.approveLabel, 'primary'), deny = el('button', a.denyLabel);
    const yes = el('button', 'Yes, approve this action', 'primary'), back = el('button', 'Back');
    const confirm = on => row.replaceChildren(...(on ? [yes, back] : [approve, deny]));
    approve.onclick = () => confirm(true); back.onclick = () => confirm(false);
    yes.onclick = () => void send({ kind: 'decide', decision: 'approve' }, 'Approved. The action runs now and its receipt appears in activity.', [yes, back]);
    deny.onclick = () => void send({ kind: 'decide', decision: 'deny' }, 'Denied. Nothing was sent.', [approve, deny]);
    confirm(false); box.append(row);
  } else if (a.kind === 'retry') {
    const retry = el('button', 'Try once more', 'primary'); retry.onclick = () => void send({ kind: 'retry' }, `${who} is trying once more.`, [retry]); box.append(retry);
  }
  return box;
}
function render(state) {
  $('sound').checked = state.soundEnabled !== false;
  $('sound').disabled = !state.userId;
  $('interval').value = String(state.intervalMinutes); $('count').textContent = state.items.length ? `· ${state.items.length}` : '';
  fail(state.error);
  const signature = JSON.stringify(state.items); if (last === signature) return; last = signature;
  $('items').replaceChildren(...state.items.map(item => {
    const button = document.createElement('button'), company = document.createElement('small'), title = document.createElement('strong'), detail = document.createElement('span');
    company.textContent = `${item.companyName} · ${item.employeeName}`; title.textContent = item.title; detail.textContent = item.detail;
    button.append(company, title, detail); button.onclick = () => api.open(item.id).catch(() => fail('This item could not open. Try again from Office.'));
    const card = document.createElement('section'), snooze = document.createElement('button'), choices = document.createElement('div');
    snooze.textContent = 'Snooze'; snooze.className = 'snooze'; snooze.setAttribute('aria-expanded', 'false'); choices.className = 'snooze-choices'; choices.hidden = true;
    snooze.onclick = () => { choices.hidden = !choices.hidden; snooze.setAttribute('aria-expanded', String(!choices.hidden)); };
    for (const days of [1, 3, 7]) {
      const option = document.createElement('button'); option.textContent = `${days} ${days === 1 ? 'day' : 'days'}`;
      option.onclick = async () => { const buttons = [...choices.querySelectorAll('button')]; buttons.forEach(b => b.disabled = true); try { await api.snooze(item.id, days); } catch { fail('Could not snooze this request. Try again.'); buttons.forEach(b => b.disabled = false); } };
      choices.append(option);
    }
    card.append(button); if (item.answer) card.append(answerFor(item)); card.append(snooze, choices); return card;
  }));
  if (!state.items.length) { const empty = document.createElement('p'); empty.textContent = 'Nothing needs you right now.'; $('items').append(empty); }
}
$('minimize').onclick = () => api.minimize();
$('maximize').onclick = () => api.maximize();
$('fix-error').onclick = () => api.fix($('error').textContent);
$('close').onclick = () => api.close();
$('sound').onchange = async event => {
  $('sound').disabled = true;
  try { await api.sound(event.target.checked); fail(''); }
  catch { await api.state().then(render).catch(()=>{}); fail('Could not save your notification sound. Try again.'); }
};
$('interval').onchange = async event => { const value = Number(event.target.value); $('interval').disabled = true; try { await api.interval(value); fail(''); } catch { await api.state().then(render).catch(()=>{}); fail('Could not save your email frequency. Try again.'); } finally { $('interval').disabled = false; } };
api.onState(render); void api.state().then(render).catch(() => fail('Could not connect to Nucleas.'));
