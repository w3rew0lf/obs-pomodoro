(function () {
  'use strict';
  const P = window.Pomo;
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const isPreview = params.has('preview');
  const WIDGETS = ['countdown', 'progress', 'activeTask', 'taskList', 'completedLog', 'dailyBadge', 'goalRing'];
  let goalSig = '';
  let S = null;
  let lastText = '';
  let lastSig = '';

  /** Settings from the control panel, with optional per-source URL overrides. */
  function cfg() {
    const o = JSON.parse(JSON.stringify(S.settings.overlay));
    const get = (k) => params.get(k);
    if (get('layout')) o.layout = get('layout');
    if (get('pos')) o.position = get('pos');
    if (get('theme')) o.theme = get('theme');
    if (get('density')) o.density = get('density');
    if (get('scale') && !isNaN(+get('scale'))) o.scale = +get('scale');
    if (get('margin') && !isNaN(+get('margin'))) o.margin = +get('margin');
    if (get('accent')) { o.accentMode = 'custom'; o.accent = '#' + get('accent').replace('#', ''); }
    if (get('widgets')) {
      const on = get('widgets').split(',').map((x) => x.trim());
      WIDGETS.forEach((w) => { o.widgets[w] = on.includes(w); });
    }
    return o;
  }

  function setBodyClass(prefix, value) {
    [...document.body.classList].filter((c) => c.startsWith(prefix)).forEach((c) => document.body.classList.remove(c));
    document.body.classList.add(prefix + value);
  }

  function render() {
    if (!S) return;
    const o = cfg();
    const s = S.settings;
    const t = S.timer;
    const mode = P.mode(S, t.modeId);
    const stage = $('stage');
    document.body.classList.remove('loading');

    setBodyClass('layout-', o.layout);
    setBodyClass('theme-', o.theme);
    setBodyClass('density-', o.density);
    stage.className = 'stage pos-' + o.position;
    const root = document.documentElement.style;
    root.setProperty('--scale', o.scale);
    root.setProperty('--margin', o.margin + 'px');
    root.setProperty('--accent', o.accentMode === 'custom' ? o.accent : mode.color);

    // which widgets
    const tasksOn = s.tasksEnabled && s.showTasksInOverlay;
    const activeTask = tasksOn && S.tasks.find((x) => x.id === (t.taskId || S.activeTaskId) && (!x.done || x.id === t.taskId));
    const upNext = tasksOn ? S.tasks.filter((x) => !x.done) : [];
    const doneToday = tasksOn ? S.stats.tasks.history.filter((x) => x.doneAt >= startOfToday()) : [];
    const show = {
      countdown: o.widgets.countdown,
      progress: o.widgets.countdown && o.widgets.progress,
      activeTask: o.widgets.activeTask && !!activeTask,
      taskList: o.widgets.taskList && upNext.length > 0,
      completedLog: o.widgets.completedLog && doneToday.length > 0,
      dailyBadge: o.widgets.dailyBadge,
      goalRing: o.widgets.goalRing !== false && (S.stats.dailyFocusGoal || 0) > 0,
    };
    WIDGETS.forEach((w) => document.querySelectorAll('.w-' + w).forEach((el) => el.classList.toggle('hidden', !show[w])));
    const anything = WIDGETS.some((w) => show[w]);
    $('ov').classList.toggle('hidden', !anything);
    // first visible section shouldn't draw a divider
    const secs = [...document.querySelectorAll('.ov > div')].filter((el) => !el.classList.contains('hidden'));
    secs.forEach((el, i) => el.classList.toggle('first', i === 0));

    // states
    const paused = t.status === 'paused';
    const over = t.status === 'overtime' || (paused && t.phase === 'overtime');
    const complete = t.status === 'complete';
    const pending = S.pending.length > 0 && s.reviewMode === 'manual';
    const ovEl = $('ov');
    ovEl.classList.toggle('is-paused', paused);
    ovEl.classList.toggle('is-over', over);
    ovEl.classList.toggle('is-complete', complete);
    $('mode').textContent = mode.name;

    let pill = '';
    let pendingPill = false;
    if (paused) pill = 'Paused';
    else if (over) pill = 'Overtime';
    else if (complete) pill = mode.kind === 'focus' ? 'Complete' : 'Break over';
    if (pending && s.overlayPending === 'badge' && !paused) { pill = 'Pending review'; pendingPill = true; }
    if (pending && s.overlayPending === 'hold' && (over || complete) && !paused) { pill = 'Wrapping up'; }
    $('pill').textContent = pill;
    $('pill').classList.toggle('pill-pending', pendingPill);

    // active task
    if (activeTask) {
      $('taskTitle').textContent = activeTask.title;
      $('taskCount').textContent = activeTask.estimate ? `${activeTask.actual}/${activeTask.estimate}` : activeTask.actual ? `${activeTask.actual}` : '';
    }

    // daily badge
    const goal = S.stats.dailyGoal;
    const done = S.stats.completed.today;
    $('badgeNum').textContent = goal ? `${done}/${goal}` : `${done}`;
    $('streak').textContent = S.stats.streak > 0 ? `${S.stats.streak}-day streak` : '';
    const dots = $('dots');
    if (!goal) dots.innerHTML = '';
    else if (goal <= 12) {
      dots.className = 'ov-dots';
      dots.innerHTML = Array.from({ length: goal }, (_, i) => `<i class="${i < done ? 'on' : ''}"></i>`).join('');
    } else {
      dots.className = 'ov-dots as-bar';
      dots.innerHTML = `<b style="width:${Math.min(100, (done / goal) * 100)}%"></b>`;
    }

    // lists
    const max = o.layout === 'bar' ? Math.min(o.maxTasks, 3) : o.maxTasks;
    $('list').innerHTML = upNext.slice(0, max).map((x) =>
      `<li class="${x.id === S.activeTaskId ? 'active' : ''}"><span class="t">${P.esc(x.title)}</span>${x.estimate ? `<span class="c">${x.actual}/${x.estimate}</span>` : ''}</li>`).join('');
    $('log').innerHTML = doneToday.slice(0, max).map((x) =>
      `<li><span class="t">${P.esc(x.title)}</span><span class="c">${x.actual}</span></li>`).join('');

    lastText = '';
    goalSig = '';
    tick();
  }

  function renderGoalRing() {
    const fg = P.focusGoal(S);
    if (!fg) return;
    const sig = `${fg.saved.toFixed(3)}|${fg.live.toFixed(3)}|${P.dur(fg.savedMs + fg.liveMs)}`;
    if (sig === goalSig) return;
    goalSig = sig;
    $('goalRingSvg').innerHTML = P.ring(fg.saved, fg.live);
    // on stream, show the running total (saved + in progress) so viewers see it climb
    $('goalNum').innerHTML = `<b>${P.dur(fg.savedMs + fg.liveMs)}</b> / ${P.dur(fg.goalMs)}`;
  }

  function startOfToday() {
    const d = new Date(P.now());
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  function tick() {
    if (!S) return;
    const v = P.view(S);
    if (v.text !== lastText) {
      $('time').textContent = v.text;
      lastText = v.text;
    }
    const sig = v.progress.toFixed(4);
    if (sig !== lastSig) {
      $('bar').style.transform = `scaleX(${v.progress})`;
      lastSig = sig;
    }
    renderGoalRing();
  }

  function celebrate(kind) {
    const el = $('celebrate');
    $('celText').textContent = kind === 'break' ? 'Break over' : 'Session complete';
    el.classList.remove('play');
    $('ov').classList.remove('flash');
    void el.offsetWidth; // restart animation
    el.classList.add('play');
    $('ov').classList.add('flash');
    clearTimeout(celebrate.h);
    celebrate.h = setTimeout(() => { el.classList.remove('play'); $('ov').classList.remove('flash'); }, 2800);
  }

  P.connect({
    state(s) { S = s; render(); },
    signal(sig) {
      // app stopped: hide rather than leave a frozen timer on stream; the next state brings it back
      if (sig.type === 'shutdown') { document.body.classList.add('loading'); return; }
      if (!S) return;
      if ((sig.type === 'complete' && sig.celebrate) || sig.type === 'celebrate') {
        celebrate(sig.kind);
        if (S.settings.sound.overlay && !isPreview) P.chime(S.settings.sound.volume, sig.kind);
      }
    },
  });
  setInterval(tick, 250);
})();
