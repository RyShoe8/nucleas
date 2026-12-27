type Action = 'talk' | 'mute' | 'deafen';
type Settings = Record<Action, string> & { enabled: boolean; sounds: boolean };
type Bridge = {
  listen(callback: (event: string) => void): void;
  configure(action: string, value?: boolean | Action): Promise<Settings>;
};
type Hooks = {
  press(): void;
  release(): void;
  silence(): void;
  toggleMute(): void;
  toggleDeaf(): void;
  mode(enabled: boolean): void;
};

export function voiceControls(hooks: Hooks) {
  const native = (window as Window & { playBoundVoice?: Bridge }).playBoundVoice;
  const el = (id: string) => document.getElementById(id)!;
  const ptt = el('ptt') as HTMLInputElement;
  const sounds = el('sounds') as HTMLInputElement;
  const hint = el('controlHint');
  const binding = el('bindTalk') as HTMLButtonElement;
  const mute = el('bindMute') as HTMLButtonElement;
  const deafen = el('bindDeafen') as HTMLButtonElement;
  const abort = new AbortController();
  const options = { signal: abort.signal, capture: true };
  let closed = false,
    waiting = false,
    recording = false,
    unavailable = false;
  let ctx: AudioContext | undefined;
  let key = 'KeyV';
  let timeout: number;
  const storageKey = 'nucleas.voice.button';
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved && /^[A-Za-z0-9]{1,32}$/.test(saved)) key = saved;
  } catch {
    /* A private browser may not persist preferences. */
  }
  function label(code: string) {
    const mouse: Record<string, string> = {
      Mouse1: 'Middle mouse',
      Mouse2: 'Right mouse',
      Mouse3: 'Mouse 4',
      Mouse4: 'Mouse 5',
    };
    return mouse[code] || code.replace(/^(Key|Digit)/, '');
  }
  function describe() {
    binding.classList.toggle('listening', recording);
    if (!native) binding.textContent = recording ? 'Listening…' : label(key);
    hint.textContent = unavailable
      ? 'Voice shortcuts stopped. Rejoin the call to retry.'
      : recording
        ? 'Press a key or mouse button. Esc cancels.'
        : ptt.checked
          ? native
            ? 'Hold to speak, even in a game.'
            : 'Hold to speak while this tab is focused.'
          : 'Turn on to talk only while holding the button.';
  }
  function apply(enabled: boolean) {
    ptt.checked = enabled;
    hooks.mode(enabled);
    describe();
  }
  async function configure(action: string, value?: boolean | Action) {
    if (!native || waiting || closed) return;
    waiting = true;
    hooks.release();
    for (const item of [ptt, binding, mute, deafen, sounds]) item.disabled = true;
    try {
      const settings = await native.configure(action, value);
      if (closed) return;
      binding.textContent = settings.talk;
      mute.textContent = settings.mute;
      deafen.textContent = settings.deafen;
      sounds.checked = settings.sounds;
      if (action !== 'sounds') apply(settings.enabled);
      unavailable = false;
    } catch {
      hooks.silence();
      unavailable = true;
    } finally {
      waiting = false;
      for (const item of [ptt, binding, mute, deafen, sounds]) item.disabled = false;
      describe();
    }
  }
  function cancel() {
    window.clearTimeout(timeout);
    recording = false;
    describe();
  }
  function input(e: KeyboardEvent | MouseEvent, down: boolean) {
    const code = 'code' in e ? e.code : 'Mouse' + e.button;
    if (recording) {
      if (!down || code === 'Mouse0') return;
      e.preventDefault();
      e.stopPropagation();
      if (code !== 'Escape' && code && code !== 'Unidentified') {
        key = code;
        try {
          localStorage.setItem(storageKey, key);
        } catch {
          /* Session only. */
        }
        apply(true);
      }
      cancel();
      return;
    }
    if (!ptt.checked || code !== key) return;
    if (!down) {
      hooks.release();
      return;
    }
    if (
      e.target instanceof HTMLSelectElement ||
      ('repeat' in e && (e.repeat || e.ctrlKey || e.metaKey || e.altKey))
    )
      return;
    e.preventDefault();
    hooks.press();
  }
  function start() {
    describe();
    if (native) {
      el('shortcuts').hidden = false;
      native.listen((event) => {
        if (closed) return;
        if (event === 'release') hooks.release();
        if (event === 'silence') hooks.silence();
        if (event === 'unavailable') {
          unavailable = true;
          hooks.silence();
          describe();
        }
        if (waiting || unavailable) return;
        if (event === 'talk' && ptt.checked) hooks.press();
        if (event === 'mute') hooks.toggleMute();
        if (event === 'deafen') hooks.toggleDeaf();
      });
      binding.onclick = () => void configure('bind', 'talk');
      mute.onclick = () => void configure('bind', 'mute');
      deafen.onclick = () => void configure('bind', 'deafen');
      sounds.onchange = () => void configure('sounds', sounds.checked);
      ptt.onchange = () => void configure('enabled', ptt.checked);
      void configure('start');
      return;
    }
    ptt.onchange = () => {
      cancel();
      apply(ptt.checked);
    };
    binding.onclick = () => {
      if (recording) {
        cancel();
        return;
      }
      hooks.silence();
      recording = true;
      describe();
      timeout = window.setTimeout(cancel, 10000);
    };
    window.addEventListener('keydown', (e) => input(e, true), options);
    window.addEventListener('keyup', (e) => input(e, false), options);
    window.addEventListener('mousedown', (e) => input(e, true), options);
    window.addEventListener('mouseup', (e) => input(e, false), options);
    window.addEventListener(
      'contextmenu',
      (e) => {
        if (ptt.checked && key === 'Mouse2') e.preventDefault();
      },
      options,
    );
    window.addEventListener(
      'blur',
      () => {
        cancel();
        hooks.release();
      },
      options,
    );
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) hooks.release();
      },
      options,
    );
  }
  function cue(on: boolean) {
    if (!sounds.checked || closed) return;
    try {
      ctx ??= new AudioContext();
      const gain = ctx.createGain(),
        tone = ctx.createOscillator(),
        t = ctx.currentTime;
      tone.frequency.value = on ? 780 : 470;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.035, t + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.085);
      tone.connect(gain).connect(ctx.destination);
      tone.start(t);
      tone.stop(t + 0.09);
    } catch {
      /* Audio feedback is optional. */
    }
  }
  function stop() {
    closed = true;
    abort.abort();
    window.clearTimeout(timeout);
    void ctx?.close();
    void native?.configure('end').catch(() => {});
  }
  return { start, stop, cue };
}
