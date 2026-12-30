(function () {
  'use strict';
  const P = window.Pomo;
  const $ = (id) => document.getElementById(id);
  const body = document.body;
  const HIDE_AFTER_MS = 4000;
  let S = null;
  let lastText = '';
  let hideTimer = null;
  let wakeLock = null;
  let wakeLockFailed = false;

  const ICON = {
    play: '<svg viewBox="0 0 24 24"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.2-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>',
    pause: '<svg viewBox="0 0 24 24"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>',
    reset: '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/></svg>',
    skip: '<svg viewBox="0 0 24 24"><path d="M5 5l9 7-9 7z"/><path d="M19 5v14"/></svg>',
    full: '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
    exitFull: '<svg viewBox="0 0 24 24"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>',
    soundOn: '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>',
    soundOff: '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9l5 6M22 9l-5 6"/></svg>',
    tag: '<svg viewBox="0 0 24 24"><path d="M3.5 12.6V4.5a1 1 0 0 1 1-1h8.1a1 1 0 0 1 .7.3l7.2 7.2a1 1 0 0 1 0 1.4l-8.1 8.1a1 1 0 0 1-1.4 0l-7.2-7.2a1 1 0 0 1-.3-.7z"/><circle cx="8.5" cy="8.5" r="1.4"/></svg>',
    amb: '<svg viewBox="0 0 24 24"><path d="M3 9c3-3 6 3 9 0s6 3 9 0M3 15c3-3 6 3 9 0s6 3 9 0"/></svg>',
    theme: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor"/></svg>',
    gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  };
  $('btnReset').innerHTML = ICON.reset;
  $('btnSkip').innerHTML = ICON.skip;
  $('btnTag').innerHTML = ICON.tag;
  $('btnAmb').innerHTML = ICON.amb;
  $('lnkControl').innerHTML = ICON.gear;

  /* ------------------------------------------------ per-device preferences */
  const pref = {
    get(k, d) { try { const v = localStorage.getItem('pomo.focus.' + k); return v === null ? d : v; } catch (_) { return d; } },
    set(k, v) { try { localStorage.setItem('pomo.focus.' + k, v); } catch (_) { /* ignore */ } },
  };
  let soundOn = pref.get('sound', 'on') === 'on';
  function renderSound() {
    $('btnSound').innerHTML = soundOn ? ICON.soundOn : ICON.soundOff;
    $('btnSound').classList.toggle('off', !soundOn);
  }
  renderSound();

  // theme: colour (default) or mono (black & white). ?theme=mono|color sets it for this device.
  const urlTheme = new URLSearchParams(location.search).get('theme');
  if (urlTheme === 'mono' || urlTheme === 'color') pref.set('theme', urlTheme);
  let theme = pref.get('theme', 'color');
  function applyTheme() {
    body.classList.toggle('theme-mono', theme === 'mono');
    document.querySelector('meta[name=theme-color]').content = theme === 'mono' ? '#000000' : '#0b0d10';
    $('btnTheme').title = theme === 'mono' ? 'Switch to colour' : 'Switch to black & white';
  }
  $('btnTheme').innerHTML = ICON.theme;
  $('btnTheme').addEventListener('click', () => {
    theme = theme === 'mono' ? 'color' : 'mono';
    pref.set('theme', theme);
    applyTheme();
  });
  applyTheme();

  // ambient sound: per device
  const Amb = window.PomoAmbient;
  let ambKind = pref.get('ambient', 'off');
  if (!Amb.KINDS.includes(ambKind)) ambKind = 'off';
  let ambVol = Number(pref.get('ambientVolume', '0.5'));
  if (!(ambVol >= 0 && ambVol <= 1)) ambVol = 0.5;
  $('ambVol').value = ambVol;
  function renderAmb() {
    $('ambChips').innerHTML = Amb.KINDS.map((k) => `<button class="chip ${k === ambKind ? 'active' : ''}" data-amb="${k}">${Amb.LABELS[k]}</button>`).join('');
    $('btnAmb').classList.toggle('off', ambKind === 'off');
    $('btnAmb').title = `Ambient sound: ${Amb.LABELS[ambKind]} (A)`;
  }
  function setAmb(k) {
    ambKind = k;
    pref.set('ambient', k);
    renderAmb();
    updateAmbient();
  }
  function updateAmbient() {
    if (!S) return;
    const t = S.timer;
    const playing = P.mode(S, t.modeId).kind === 'focus' && t.status === 'running';
    Amb.update({ kind: ambKind, volume: ambVol, playing });
  }
  $('ambChips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-amb]');
    if (b) { P.unlockAudio(); setAmb(b.dataset.amb); }
  });
  $('ambVol').addEventListener('input', () => {
    ambVol = Number($('ambVol').value);
    pref.set('ambientVolume', String(ambVol));
    updateAmbient();
  });
  renderAmb();

  // popovers (tag, ambient)
  function togglePop(id) {
    const el = $(id);
    const open = el.hidden;
    $('tagPop').hidden = true;
    $('ambPop').hidden = true;
    el.hidden = !open;
  }
  $('btnTag').addEventListener('click', () => togglePop('tagPop'));
  $('btnAmb').addEventListener('click', () => togglePop('ambPop'));
  $('tagChips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tag]');
    if (b) send('tag-set', { id: b.dataset.tag || null });
  });

  /* ------------------------------------------------------- show / hide UI */
  function showUI() {
    body.classList.add('ui-shown');
    document.documentElement.style.setProperty('--fh', document.querySelector('.bottom').offsetHeight + 'px');
    body.classList.remove('idle-cursor');
    $('hint').classList.remove('show');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hideUI, HIDE_AFTER_MS);
  }
  function hideUI() {
    clearTimeout(hideTimer);
    body.classList.remove('ui-shown');
    body.classList.add('idle-cursor');
    $('tagPop').hidden = true;
    $('ambPop').hidden = true;
  }
  const interactive = (el) => el.closest('button, a, input, label, .modes, .review, .pop, .dtoast');
  document.addEventListener('pointerup', (e) => {
    P.unlockAudio();
    requestWakeLock();
    if (interactive(e.target)) { showUI(); return; } // keep controls up while using them
    if (body.classList.contains('ui-shown')) hideUI(); else showUI();
  });
  let lastMove = 0;
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || Date.now() - lastMove < 200) return;
    lastMove = Date.now();
    showUI();
  });

  /* -------------------------------------------------------------- actions */
  async function send(action, data) {
    try { await P.send(action, data); } catch (e) { flashNote(e.message); }
  }
  let noteTimer = null;
  function flashNote(msg) {
    $('note').textContent = msg;
    showUI();
    clearTimeout(noteTimer);
    noteTimer = setTimeout(renderNote, 3500);
  }
  const finished = (t) => t.status === 'overtime' || t.status === 'complete' || (t.status === 'paused' && t.phase === 'overtime');

  // distraction log
  let dToastTimer = null;
  async function logDistraction() {
    if (!S || !canDistract(S)) return;
    try { await P.send('distraction'); } catch (e) { flashNote(e.message); return; }
    $('dtoast').hidden = false;
    clearTimeout(dToastTimer);
    dToastTimer = setTimeout(() => { $('dtoast').hidden = true; }, 4500);
  }
  const canDistract = (s) => {
    const t = s.timer;
    const countdown = t.status === 'running' || (t.status === 'paused' && t.phase === 'countdown');
    const over = t.status === 'overtime' || (t.status === 'paused' && t.phase === 'overtime');
    return P.mode(s, t.modeId).kind === 'focus' && !!t.sessionId && (countdown || over);
  };
  $('btnDistract').addEventListener('click', logDistraction);
  $('dUndo').addEventListener('click', () => {
    $('dtoast').hidden = true;
    send('distraction-undo');
  });

  $('btnToggle').addEventListener('click', () => send('toggle'));
  $('btnReset').addEventListener('click', () => send('reset'));
  $('btnSkip').addEventListener('click', () => send('skip'));
  $('adj').addEventListener('click', (e) => {
    const b = e.target.closest('[data-adjust]');
    if (b) send('adjust', { deltaMs: Number(b.dataset.adjust) });
  });
  $('modes').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]');
    if (b) send('mode', { modeId: b.dataset.mode });
  });
  $('review').addEventListener('click', (e) => {
    const b = e.target.closest('[data-decide]');
    if (b && S && S.pending[0]) send('review', { id: S.pending[0].id, decision: b.dataset.decide, note: '' });
  });
  $('btnSound').addEventListener('click', () => {
    soundOn = !soundOn;
    pref.set('sound', soundOn ? 'on' : 'off');
    renderSound();
    if (soundOn) P.chime(S ? S.settings.sound.volume : 0.6, 'focus');
  });

  /* ------------------------------------------------------------ fullscreen */
  const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
  const canFullscreen = !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
  const standalone = matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches || navigator.standalone === true;
  function toggleFullscreen() {
    if (fsEl()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else {
      const el = document.documentElement;
      const req = el.requestFullscreen || el.webkitRequestFullscreen;
      if (req) Promise.resolve(req.call(el, { navigationUI: 'hide' })).catch(() => {});
    }
  }
  function renderFull() { $('btnFull').innerHTML = fsEl() ? ICON.exitFull : ICON.full; }
  $('btnFull').hidden = !canFullscreen || standalone;
  $('btnFull').addEventListener('click', toggleFullscreen);
  document.addEventListener('fullscreenchange', renderFull);
  document.addEventListener('webkitfullscreenchange', renderFull);
  renderFull();

  /* --------------------------------------------- keep the screen switched on */
  async function requestWakeLock() {
    if (wakeLock || document.visibilityState !== 'visible') return;
    if (!('wakeLock' in navigator)) { wakeLockFailed = true; renderNote(); return; }
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
      wakeLockFailed = false;
    } catch (_) { wakeLockFailed = true; }
    renderNote();
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') requestWakeLock(); });

  function renderNote() {
    const notes = [];
    if (wakeLockFailed) notes.push("This browser can't keep the screen on over this connection, so set your device's auto-lock or sleep to Never while you focus.");
    if (!canFullscreen && !standalone) notes.push('For full screen on iPhone, use Share → Add to Home Screen and open it from there.');
    $('note').textContent = notes.join(' ');
  }

  /* --------------------------------------------------------------- render */
  function render() {
    if (!S) return;
    const s = S.settings;
    const t = S.timer;
    const mode = P.mode(S, t.modeId);
    body.classList.remove('loading');
    document.documentElement.style.setProperty('--accent', mode.color);

    const paused = t.status === 'paused';
    const over = t.status === 'overtime' || (paused && t.phase === 'overtime');
    body.classList.toggle('is-paused', paused);
    body.classList.toggle('is-over', over);
    body.classList.toggle('is-complete', t.status === 'complete');

    $('mode').textContent = mode.name;
    const tag = mode.kind === 'focus' ? P.tag(S, t.sessionId ? t.tagId : S.currentTagId) : null;
    $('modeTag').innerHTML = tag ? `<i style="background:${tag.color}"></i>${P.esc(tag.name)}` : '';
    $('btnTag').classList.toggle('off', !P.tag(S, S.currentTagId));
    $('btnTag').title = `Tag: ${P.tag(S, S.currentTagId) ? P.tag(S, S.currentTagId).name : 'none'}`;
    $('tagChips').innerHTML = [{ id: '', name: 'No tag', color: '' }, ...s.tags].map((x) =>
      `<button class="chip ${(x.id || null) === S.currentTagId ? 'active' : ''}" data-tag="${x.id}">${x.color ? `<i style="background:${x.color}"></i>` : ''}${P.esc(x.name)}</button>`).join('')
      + (s.tags.length ? '' : '<span class="muted">Add tags in the control panel under Settings.</span>');

    // distractions
    const dOk = canDistract(S);
    const dn = t.distractions || 0;
    $('btnDistract').hidden = !dOk;
    $('btnDistract').textContent = dn ? `Distracted · ${dn}` : 'Distracted';
    $('dcount').textContent = mode.kind === 'focus' && t.sessionId && dn ? `${dn} distraction${dn === 1 ? '' : 's'}` : '';
    if (!dn) $('dtoast').hidden = true;
    updateAmbient();
    $('pill').textContent = paused ? 'Paused'
      : over ? 'Overtime'
        : t.status === 'complete' ? (mode.kind === 'focus' ? 'Complete' : 'Break over')
          : t.status === 'idle' ? 'Ready' : '';

    // task
    let task = '';
    if (s.tasksEnabled && mode.kind === 'focus') {
      const x = S.tasks.find((k) => k.id === (t.sessionId ? t.taskId : S.activeTaskId));
      if (x) {
        const cnt = x.estimate ? `${x.actual}/${x.estimate}` : x.actual ? `${x.actual}` : '';
        task = `<span class="lbl">${t.sessionId ? 'Now' : 'Next'}</span>${P.esc(x.title)}${cnt ? `<span class="cnt">${cnt}</span>` : ''}`;
      }
    }
    $('task').innerHTML = task;

    goalSig = '';

    // controls
    $('btnToggle').innerHTML = t.status === 'running' || t.status === 'overtime' ? ICON.pause : ICON.play;
    $('btnToggle').setAttribute('aria-label', { idle: 'Start', running: 'Pause', paused: 'Resume', overtime: 'Pause', complete: 'Start next' }[t.status]);
    $('btnSkip').setAttribute('aria-label', finished(t) ? 'Next' : 'Skip');
    document.querySelectorAll('#adj [data-adjust]').forEach((b) => { b.disabled = finished(t); });
    $('modes').innerHTML = s.modes.map((m) =>
      `<button class="chip ${m.id === t.modeId ? 'active' : ''}" data-mode="${m.id}"><i style="background:${m.color}"></i>${P.esc(m.name)}</button>`).join('');

    // pending review
    const p = s.reviewMode === 'manual' && S.pending[0];
    $('review').hidden = !p;
    body.classList.toggle('has-review', !!p);
    if (p) $('reviewText').textContent = `${p.modeName} finished${S.pending.length > 1 ? ` (+${S.pending.length - 1})` : ''}`;

    lastText = '';
    tick();
  }

  function tick() {
    if (!S) return;
    const v = P.view(S);
    if (v.text !== lastText) {
      const el = $('time');
      el.textContent = v.text;
      el.className = 'time' + (v.text.length >= 6 ? ` len${Math.min(8, v.text.length)}` : '');
      document.title = `${v.text} · ${P.mode(S, S.timer.modeId).name}`;
      lastText = v.text;
    }
    $('bar').style.transform = `scaleX(${v.progress})`;
    renderGoal();
    const now = new Date();
    $('clock').textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  // daily goal: focus-minutes ring (fills live while you focus) + Pomodoro dots
  let goalSig = '';
  function renderGoal() {
    const st = S.stats;
    const goal = st.dailyGoal;
    const done = st.completed.today;
    const fg = P.focusGoal(S);
    const sig = [goal, done, st.streak, fg ? (fg.saved.toFixed(3) + fg.live.toFixed(3)) : '-', fg ? P.dur(fg.savedMs + fg.liveMs) : ''].join('|');
    if (sig === goalSig) return;
    goalSig = sig;
    let g = '';
    if (fg) {
      const live = fg.liveMs >= 60000 ? ` <span class="live">+${P.dur(fg.liveMs)}</span>` : '';
      g += `${P.ring(fg.saved, fg.live)}<span class="gtext"><b>${P.dur(fg.savedMs)}</b>${live} / ${P.dur(fg.goalMs)}</span>`;
    }
    if (goal) {
      if (!fg && goal <= 12) g += `<span class="dots">${Array.from({ length: goal }, (_, i) => `<i class="${i < done ? 'on' : ''}"></i>`).join('')}</span>`;
      g += `<span>${fg ? '· ' : ''}${done}/${goal} today</span>`;
    } else if (done && !fg) g += `<span>${done} today</span>`;
    if (st.streak && (goal || fg)) g += `<span>· ${st.streak}-day streak</span>`;
    $('goal').innerHTML = g;
  }

  /* ------------------------------------------------------------- keyboard */
  document.addEventListener('keydown', (e) => {
    if (!S || e.ctrlKey || e.metaKey || e.altKey) return;
    showUI();
    if (e.code === 'Space') { e.preventDefault(); send('toggle'); }
    else if (e.key === 'r' || e.key === 'R') send('reset');
    else if (e.key === 's' || e.key === 'S' || e.key === 'n' || e.key === 'N') send('skip');
    else if (e.key === 'f' || e.key === 'F') toggleFullscreen();
    else if (e.key === 't' || e.key === 'T') $('btnTheme').click();
    else if (e.key === 'd' || e.key === 'D') logDistraction();
    else if (e.key === 'a' || e.key === 'A') { P.unlockAudio(); setAmb(Amb.KINDS[(Amb.KINDS.indexOf(ambKind) + 1) % Amb.KINDS.length]); flashNote(`Ambient sound: ${Amb.LABELS[ambKind]}`); }
    else if (e.key === 'Escape') hideUI();
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (!finished(S.timer)) send('adjust', { deltaMs: e.shiftKey ? 300000 : 60000 }); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); if (!finished(S.timer)) send('adjust', { deltaMs: e.shiftKey ? -300000 : -60000 }); }
    else if (/^[1-9]$/.test(e.key)) { const m = S.settings.modes[Number(e.key) - 1]; if (m) send('mode', { modeId: m.id }); }
  });

  /* -------------------------------------------------------------- connect */
  P.connect({
    state(s) { S = s; render(); },
    signal(sig) {
      if (sig.type === 'shutdown') {
        Amb.update({ playing: false });
        $('note').textContent = 'OBS Pomodoro was stopped on the computer. Open the app there to start it again; this screen reconnects by itself.';
        showUI();
        clearTimeout(hideTimer);
        return;
      }
      if (!S) return;
      if (sig.type === 'complete' || sig.type === 'celebrate') {
        body.classList.remove('flash');
        void body.offsetWidth;
        body.classList.add('flash');
        if (sig.type === 'complete' && soundOn) P.chime(S.settings.sound.volume, sig.kind);
      }
    },
    status(ok) {
      $('conn').classList.toggle('bad', !ok);
      if (ok) renderNote();
    },
  });
  setInterval(tick, 250);

  // first visit: show where the controls are, then get out of the way
  renderNote();
  $('hint').classList.add('show');
  setTimeout(() => $('hint').classList.remove('show'), 3500);
  body.classList.add('idle-cursor');
  requestWakeLock();
})();
