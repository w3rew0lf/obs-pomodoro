/* Shared client helpers for /control and /overlay. Clients never count time on
   their own: they render from server timestamps, corrected by the server clock offset. */
(function () {
  'use strict';
  const P = (window.Pomo = {});
  let offset = 0;

  P.now = () => Date.now() + offset;
  const pad = (n) => String(n).padStart(2, '0');

  P.connect = function (h) {
    let es = null;
    function open() {
      es = new EventSource('/events');
      es.addEventListener('state', (e) => {
        const s = JSON.parse(e.data);
        offset = s.serverNow - Date.now();
        h.state && h.state(s);
      });
      es.addEventListener('clock', (e) => { offset = JSON.parse(e.data).serverNow - Date.now(); });
      es.addEventListener('signal', (e) => h.signal && h.signal(JSON.parse(e.data)));
      es.onopen = () => h.status && h.status(true);
      es.onerror = () => {
        h.status && h.status(false);
        if (es.readyState === 2) setTimeout(open, 2000); // closed for good: reopen ourselves
      };
    }
    open();
  };

  P.fmt = function (ms, ceil) {
    let s = ceil ? Math.ceil(ms / 1000) : Math.floor(ms / 1000);
    if (s < 0) s = 0;
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return h ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
  };

  P.dur = function (ms) {
    const mins = Math.round((ms || 0) / 60000);
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return h ? `${h}h ${m}m` : `${m}m`;
  };

  /** What the clock face should show right now. */
  P.view = function (s) {
    const t = s.timer;
    const now = P.now();
    let ms = 0;
    let over = false;
    switch (t.status) {
      case 'running': ms = Math.max(0, t.endTimestamp - now); break;
      case 'paused':
        if (t.phase === 'overtime') { ms = t.overtimeElapsedMs; over = true; } else ms = t.remainingMs;
        break;
      case 'overtime': ms = Math.max(0, now - t.overtimeStartedAt); over = true; break;
      case 'complete': ms = 0; break;
      default: ms = t.remainingMs;
    }
    const done = over || t.status === 'complete';
    const progress = done ? 1 : t.durationMs ? Math.min(1, Math.max(0, 1 - ms / t.durationMs)) : 0;
    return { ms, over, progress, text: over ? `+${P.fmt(ms, false)}` : P.fmt(ms, true) };
  };

  P.mode = (s, id) => s.settings.modes.find((m) => m.id === id) || s.settings.modes[0];
  P.tag = (s, id) => (id ? s.settings.tags.find((t) => t.id === id) || null : null);

  /** Focus time not saved yet: the session in progress plus any waiting for review. */
  P.liveFocusMs = function (s) {
    const t = s.timer;
    const finished = t.status === 'overtime' || t.status === 'complete' || (t.status === 'paused' && t.phase === 'overtime');
    let ms = 0;
    for (const p of s.pending) if (!(p.id === t.sessionId && finished)) ms += p.focusMs || 0;
    if (P.mode(s, t.modeId).kind !== 'focus' || !t.sessionId) return ms;
    const v = P.view(s);
    if (!finished) ms += Math.max(0, t.durationMs - v.ms);
    else {
      const p = s.pending.find((x) => x.id === t.sessionId);
      ms += (p ? p.plannedMs : 0) + (v.over ? v.ms : 0);
    }
    return ms;
  };

  /** Progress ring: `saved` and `live` are fractions of the goal (live is drawn faintly after saved). */
  P.ring = function (saved, live, cls) {
    const a = Math.max(0, Math.min(1, saved || 0)) * 100;
    const b = Math.max(0, Math.min(100 - a, (live || 0) * 100));
    const arc = (k, len, off) => `<circle class="${k}" cx="18" cy="18" r="15.5" pathLength="100" stroke-dasharray="${len.toFixed(2)} 100" stroke-dashoffset="${(-off).toFixed(2)}"/>`;
    return `<svg class="ring ${cls || ''} ${a >= 100 ? 'ring-done' : ''}" viewBox="0 0 36 36" aria-hidden="true"><g transform="rotate(-90 18 18)">` +
      `<circle class="ring-track" cx="18" cy="18" r="15.5"/>${b > 0.05 ? arc('ring-live', b, a) : ''}${a > 0.05 ? arc('ring-fill', a, 0) : ''}</g></svg>`;
  };

  /** Daily focus-minutes goal: { goalMs, savedMs, liveMs, saved, live } or null when off. */
  P.focusGoal = function (s) {
    const goalMs = (s.stats.dailyFocusGoal || 0) * 60000;
    if (!goalMs) return null;
    const savedMs = s.stats.focusMs.today;
    const liveMs = P.liveFocusMs(s);
    return { goalMs, savedMs, liveMs, saved: savedMs / goalMs, live: liveMs / goalMs };
  };

  P.audioCtx = function () { P.unlockAudio(); return ctx; };

  async function post(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
    return j;
  }
  P.send = (action, data) => post('/api/cmd', Object.assign({ action }, data || {}));
  P.saveSettings = (patch) => post('/api/settings', patch);

  P.esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* Soft three-note chime synthesised with WebAudio (no audio files needed). */
  let ctx = null;
  P.unlockAudio = function () {
    try {
      if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (ctx.state === 'suspended') ctx.resume();
    } catch (_) { /* no audio */ }
  };
  P.chime = function (volume, kind) {
    P.unlockAudio();
    if (!ctx) return;
    const v = Math.max(0, Math.min(1, volume == null ? 0.6 : volume)) * 0.35;
    const notes = kind === 'break' ? [1046.5, 783.99, 659.25] : [659.25, 880, 1318.5];
    const t0 = ctx.currentTime + 0.02;
    notes.forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      const t = t0 + i * 0.16;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(v, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 1.5);
    });
  };
})();
