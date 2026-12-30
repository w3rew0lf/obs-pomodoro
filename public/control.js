(function () {
  'use strict';
  const P = window.Pomo;
  const $ = (id) => document.getElementById(id);
  const qsa = (sel, root) => [...(root || document).querySelectorAll(sel)];
  let S = null;
  let editingTaskId = null;
  let dragId = null;
  let draftModes = null;
  let modesDirty = false;
  let lastText = '';

  /* ----------------------------------------------------------- utilities */
  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast.h);
    toast.h = setTimeout(() => el.classList.remove('show'), 2600);
  }
  async function send(action, data) {
    try { await P.send(action, data); } catch (e) { toast(e.message); }
  }
  async function saveSettings(patch) {
    try { await P.saveSettings(patch); } catch (e) { toast(e.message); }
  }
  const getPath = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
  const patchFor = (p, v) => p.split('.').reduceRight((acc, k) => ({ [k]: acc }), v);
  const fmtTime = (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const fmtDate = (ts) => {
    const d = new Date(ts);
    const today = new Date();
    const same = d.toDateString() === today.toDateString();
    return same ? `Today ${fmtTime(ts)}` : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${fmtTime(ts)}`;
  };
  const isFinished = (t) => t.status === 'overtime' || t.status === 'complete' || (t.status === 'paused' && t.phase === 'overtime');
  const canDistract = (s) => {
    const t = s.timer;
    const live = t.status === 'running' || t.status === 'overtime' || t.status === 'paused';
    return P.mode(s, t.modeId).kind === 'focus' && !!t.sessionId && live;
  };
  const tagLabel = (id, fallbackName, fallbackColor) => {
    const tg = P.tag(S, id);
    const name = tg ? tg.name : id ? fallbackName || 'Removed tag' : '';
    const color = tg ? tg.color : fallbackColor || '#888';
    return name ? `<span class="ttag"><i style="background:${color}"></i>${P.esc(name)}</span>` : '';
  };
  const tagOptions = (sel) => `<option value="">No tag</option>` + S.settings.tags.map((x) => `<option value="${x.id}" ${x.id === sel ? 'selected' : ''}>${P.esc(x.name)}</option>`).join('');
  const goalHtml = (fg) => {
    if (!fg) return '';
    const live = fg.liveMs >= 60000 ? ` <span class="live">+${P.dur(fg.liveMs)} in progress</span>` : '';
    const left = fg.goalMs - fg.savedMs;
    return `${P.ring(fg.saved, fg.live)}<div><div><b>${P.dur(fg.savedMs)}</b> of ${P.dur(fg.goalMs)} focus${live}</div>` +
      `<div class="small">${left > 0 ? `${P.dur(left)} to go` : 'Focus goal reached'}</div></div>`;
  };

  /* ---------------------------------------------------------------- tabs */
  function showTab(name) {
    qsa('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
    qsa('.tab').forEach((s) => s.classList.toggle('active', s.id === 'tab-' + name));
    try { localStorage.setItem('pomo.tab', name); } catch (_) { /* ignore */ }
    if (name === 'overlay') fitPreview();
  }
  qsa('#tabs button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
  try { const t = localStorage.getItem('pomo.tab'); if (t && $('tab-' + t)) showTab(t); } catch (_) { /* ignore */ }

  /* -------------------------------------------------------------- render */
  function render() {
    if (!S) return;
    const s = S.settings;
    const t = S.timer;
    const mode = P.mode(S, t.modeId);
    document.body.className = 'theme-' + s.controlTheme;
    document.documentElement.style.setProperty('--accent', mode.color);

    // mode tabs
    $('modeTabs').innerHTML = s.modes.map((m, i) =>
      `<button class="mode-tab ${m.id === t.modeId ? 'active' : ''}" data-mode="${m.id}" title="Press ${i + 1}">
        <span class="d" style="background:${m.color}"></span>${P.esc(m.name)}<span class="n">${m.minutes}m</span></button>`).join('');

    // state
    const card = document.querySelector('.timer-card');
    const paused = t.status === 'paused';
    const over = t.status === 'overtime' || (paused && t.phase === 'overtime');
    card.classList.toggle('is-paused', paused);
    card.classList.toggle('is-over', over);
    card.classList.toggle('is-running', t.status === 'running');
    const pill = {
      idle: 'Ready', running: mode.kind === 'focus' ? 'Focusing' : 'On break', paused: 'Paused',
      overtime: 'Overtime', complete: mode.kind === 'focus' ? 'Complete' : 'Break over',
    }[t.status];
    $('statePill').textContent = paused && t.phase === 'overtime' ? 'Overtime · paused' : pill;
    $('btnToggle').textContent = { idle: 'Start', running: 'Pause', paused: 'Resume', overtime: 'Pause', complete: 'Start next' }[t.status];
    $('btnSkip').textContent = isFinished(t) ? 'Next' : 'Skip';
    $('btnSkip').title = isFinished(t) ? 'Finish and go to the next mode (S)' : 'Skip to the next mode (S)';
    qsa('#adjust [data-adjust]').forEach((b) => { b.disabled = isFinished(t); });

    // task line
    const curTask = S.tasks.find((x) => x.id === t.taskId);
    const active = S.tasks.find((x) => x.id === S.activeTaskId);
    let tl = '';
    if (!s.tasksEnabled) tl = '';
    else if (curTask && t.sessionId) tl = `Working on <b>${P.esc(curTask.title)}</b>`;
    else if (active && mode.kind === 'focus') tl = `Next up: <b>${P.esc(active.title)}</b>`;
    else if (mode.kind === 'focus') tl = 'No active task';
    $('taskLine').innerHTML = tl;

    // session tag (focus only) and distractions
    const curTag = t.sessionId && mode.kind === 'focus' ? t.tagId : S.currentTagId;
    $('tagRow').innerHTML = s.tags.length && mode.kind === 'focus'
      ? [{ id: '', name: 'No tag', color: '' }, ...s.tags].map((x) =>
        `<button class="tchip ${(x.id || null) === (curTag || null) ? 'active' : ''}" data-tag="${x.id}" style="--tc:${x.color || 'var(--line)'}">${x.color ? `<i style="background:${x.color}"></i>` : ''}${P.esc(x.name)}</button>`).join('')
      : '';
    const dOk = canDistract(S);
    const dn = t.distractions || 0;
    $('btnDistract').hidden = !dOk;
    $('btnDistract').textContent = dn ? `Distracted · ${dn}` : 'Distracted';
    $('btnUndoDistract').hidden = !(dOk && dn);

    // cycle
    const every = s.cycle.longBreakEvery;
    const n = S.cycle.focusCount;
    $('cycleLine').textContent = every > 0
      ? `${n} focus session${n === 1 ? '' : 's'} completed · long break after ${every - (n % every)} more`
      : `${n} focus sessions completed`;

    renderToday();
    renderTasks();
    renderReviews();
    renderStats();
    fillSettings();
    renderModesEditor();
    renderTagsEditor();
    lastText = '';
    tick.goalSig = '';
    tick();
  }

  function tick() {
    if (!S) return;
    const v = P.view(S);
    if (v.text !== lastText) {
      $('time').textContent = v.text;
      document.title = `${v.text} · ${P.mode(S, S.timer.modeId).name}`;
      lastText = v.text;
    }
    $('progress').style.transform = `scaleX(${v.progress})`;
    const fg = P.focusGoal(S);
    const gsig = fg ? `${fg.saved.toFixed(3)}|${fg.live.toFixed(3)}|${P.dur(fg.liveMs)}` : '-';
    if (gsig !== tick.goalSig) {
      tick.goalSig = gsig;
      $('todayGoalMin').innerHTML = goalHtml(fg);
      $('stGoalMin').innerHTML = goalHtml(fg);
    }
    const ot = document.querySelector('[data-live-ot]');
    if (ot) ot.textContent = `+${P.fmt(v.ms, false)} overtime`;
  }

  function renderToday() {
    const st = S.stats;
    const goal = st.dailyGoal;
    $('todayNum').textContent = goal ? `${st.completed.today} / ${goal}` : `${st.completed.today}`;
    $('todayFocus').textContent = P.dur(st.focusMs.today);
    $('todayStreak').textContent = `${st.streak} day${st.streak === 1 ? '' : 's'}`;
    $('todayBar').style.width = goal ? `${Math.min(100, (st.completed.today / goal) * 100)}%` : '0%';
  }

  /* --------------------------------------------------------------- tasks */
  function renderTasks() {
    const s = S.settings;
    $('tasksCard').classList.toggle('tasks-disabled', !s.tasksEnabled);
    if (editingTaskId && S.tasks.some((x) => x.id === editingTaskId)) return; // don't clobber an open edit
    editingTaskId = null;
    const list = $('taskList');
    if (!S.tasks.length) {
      list.innerHTML = '<li class="empty">No tasks yet. Add one above, then click it to make it the active task.</li>';
    } else {
      list.innerHTML = S.tasks.map((x) => {
        const est = x.estimate;
        const overrun = est && x.actual > est;
        const pomos = est ? `${x.actual}/${est}` : x.actual ? `${x.actual}` : '';
        return `<li class="task ${x.done ? 'done' : ''} ${x.id === S.activeTaskId ? 'active' : ''}" draggable="true" data-id="${x.id}">
          <span class="grip" title="Drag to reorder">⋮⋮</span>
          <input type="checkbox" class="chk" ${x.done ? 'checked' : ''} title="Mark done">
          <span class="target" title="Active task"></span>
          <button class="title" title="${x.done ? '' : 'Click to make active · double-click to edit'}">${P.esc(x.title)}</button>
          <span class="pomos ${overrun ? 'overrun' : ''}" title="Actual / estimated Pomodoros">${pomos}</span>
          <button class="icon edit" title="Edit">✎</button>
          <button class="icon del" title="Delete">✕</button>
        </li>`;
      }).join('');
    }
    const open = S.tasks.filter((x) => !x.done).length;
    const done = S.tasks.length - open;
    $('tasksSummary').textContent = S.tasks.length ? `${open} open · ${done} done` : '';
    $('clearDone').style.visibility = done ? 'visible' : 'hidden';
  }

  function startEdit(li) {
    const id = li.dataset.id;
    const task = S.tasks.find((x) => x.id === id);
    if (!task) return;
    editingTaskId = id;
    li.draggable = false;
    li.innerHTML = `<form class="task-edit"><input value="${P.esc(task.title)}" maxlength="120" aria-label="Task name">
      <input type="number" min="0" max="99" value="${task.estimate == null ? '' : task.estimate}" placeholder="Est." aria-label="Estimated Pomodoros">
      <button class="btn small primary">Save</button><button type="button" class="btn small ghost cancel">Cancel</button></form>`;
    const form = li.querySelector('form');
    const [title, est] = form.querySelectorAll('input');
    title.focus();
    title.select();
    const done = () => { editingTaskId = null; render(); };
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      editingTaskId = null;
      await send('task-update', { id, title: title.value, estimate: est.value === '' ? null : Number(est.value) });
    });
    form.querySelector('.cancel').addEventListener('click', done);
    form.addEventListener('keydown', (e) => { if (e.key === 'Escape') done(); });
  }

  $('taskForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = $('taskTitleIn').value.trim();
    if (!title) return;
    const est = $('taskEstIn').value;
    await send('task-add', { title, estimate: est === '' ? null : Number(est) });
    $('taskTitleIn').value = '';
    $('taskEstIn').value = '';
    $('taskTitleIn').focus();
  });
  $('clearDone').addEventListener('click', () => send('task-clear-done'));

  const list = $('taskList');
  list.addEventListener('click', (e) => {
    const li = e.target.closest('.task');
    if (!li || editingTaskId) return;
    const id = li.dataset.id;
    if (e.target.classList.contains('chk')) send('task-update', { id, done: e.target.checked });
    else if (e.target.classList.contains('del')) {
      const task = S.tasks.find((x) => x.id === id);
      if (confirm(`Delete "${task ? task.title : 'this task'}"?`)) send('task-delete', { id });
    } else if (e.target.classList.contains('edit')) startEdit(li);
    else if (e.target.classList.contains('title') || e.target.classList.contains('target')) {
      const task = S.tasks.find((x) => x.id === id);
      if (task && !task.done) send('task-active', { id: S.activeTaskId === id ? null : id });
    }
  });
  list.addEventListener('dblclick', (e) => {
    const li = e.target.closest('.task');
    if (li && e.target.classList.contains('title')) startEdit(li);
  });
  list.addEventListener('dragstart', (e) => {
    const li = e.target.closest('.task');
    if (!li) return;
    dragId = li.dataset.id;
    li.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragId);
  });
  list.addEventListener('dragover', (e) => {
    if (!dragId) return;
    e.preventDefault();
    qsa('.drop-above', list).forEach((x) => x.classList.remove('drop-above'));
    const li = e.target.closest('.task');
    if (li && li.dataset.id !== dragId) li.classList.add('drop-above');
  });
  list.addEventListener('dragend', () => {
    dragId = null;
    qsa('.dragging, .drop-above', list).forEach((x) => x.classList.remove('dragging', 'drop-above'));
  });
  list.addEventListener('drop', (e) => {
    e.preventDefault();
    if (!dragId) return;
    const target = e.target.closest('.task');
    const ids = S.tasks.map((x) => x.id).filter((id) => id !== dragId);
    const at = target ? ids.indexOf(target.dataset.id) : ids.length;
    ids.splice(at < 0 ? ids.length : at, 0, dragId);
    dragId = null;
    send('task-reorder', { ids });
  });

  /* ------------------------------------------------------------- reviews */
  let reviewSig = '';
  function renderReviews() {
    const box = $('reviews');
    const t = S.timer;
    const sig = S.pending.map((p) => [p.id, p.overtimeMs, p.tagId, p.distractions].join(':')).join(',') + '|' + t.sessionId + t.status + t.phase + '|' + S.settings.tags.map((x) => x.id + x.name).join();
    if (sig === reviewSig) return;
    reviewSig = sig;
    const notes = {};
    const tags = {};
    qsa('.review', box).forEach((el) => {
      notes[el.dataset.id] = el.querySelector('input').value;
      const sel = el.querySelector('select');
      if (sel && sel.dataset.touched) tags[el.dataset.id] = sel.value;
    });
    const hadFocus = box.contains(document.activeElement) ? document.activeElement.closest('.review') : null;
    const focusId = hadFocus && hadFocus.dataset.id;
    box.innerHTML = S.pending.map((p) => {
      const live = t.sessionId === p.id && isFinished(t) && t.status !== 'complete';
      const ot = live ? '<span class="ot" data-live-ot></span>' : p.overtimeMs ? `<span class="ot">+${P.fmt(p.overtimeMs)} overtime</span>` : '';
      return `<div class="review" data-id="${p.id}" style="--rc:${p.color || 'var(--accent)'}">
        <div class="title"><span>${P.esc(p.modeName)} finished</span><span class="muted">${fmtTime(p.completedAt)}</span></div>
        <div class="meta">${P.dur(p.plannedMs)} planned${p.taskTitle ? ` · ${P.esc(p.taskTitle)}` : ''} ${ot ? '· ' + ot : ''}</div>
        <input placeholder="Quick note (optional)" maxlength="280" value="${P.esc(notes[p.id] || '')}">
        ${S.settings.tags.length ? `<select aria-label="Tag" ${tags[p.id] !== undefined ? 'data-touched="1"' : ''}>${tagOptions(tags[p.id] !== undefined ? tags[p.id] : p.tagId)}</select>` : ''}
        ${p.distractions ? `<div class="meta">${p.distractions} distraction${p.distractions === 1 ? '' : 's'} logged</div>` : ''}
        <div class="acts"><button class="btn primary" data-decide="save">Save</button><button class="btn ghost" data-decide="discard">Discard</button></div>
        <div class="hint">${live ? 'Overtime counts toward this session until you decide.' : 'You can decide later; the timer keeps going.'}</div>
      </div>`;
    }).join('');
    if (focusId) { const el = box.querySelector(`.review[data-id="${focusId}"] input`); if (el) el.focus(); }
  }
  $('reviews').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-decide]');
    if (!btn) return;
    const card = btn.closest('.review');
    send('review', reviewPayload(card, btn.dataset.decide));
  });
  $('reviews').addEventListener('change', (e) => { if (e.target.tagName === 'SELECT') e.target.dataset.touched = '1'; });
  $('reviews').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') send('review', reviewPayload(e.target.closest('.review'), 'save'));
  });
  function reviewPayload(card, decision) {
    const sel = card.querySelector('select');
    const out = { id: card.dataset.id, decision, note: card.querySelector('input').value };
    if (sel) out.tagId = sel.value || null;
    return out;
  }

  /* --------------------------------------------------------------- stats */
  function renderStats() {
    const st = S.stats;
    const goal = st.dailyGoal;
    $('stToday').textContent = goal ? `${st.completed.today} / ${goal}` : `${st.completed.today}`;
    $('stGoalBar').style.width = goal ? `${Math.min(100, (st.completed.today / goal) * 100)}%` : '0%';
    $('stStreak').textContent = st.streak ? `${st.streak}-day streak of hitting your goal` : 'No streak yet. Hit your goal today to start one.';
    const ds = st.distractions;
    $('stDistToday').textContent = ds.today;
    $('stDistWeek').textContent = ds.week;
    $('stDistPer').textContent = ds.savedSessions ? ds.perSession.toFixed(1) : '–';
    $('stDistClean').textContent = ds.savedSessions ? `${Math.round((ds.cleanSessions / ds.savedSessions) * 100)}%` : '–';
    $('stDistClean').title = `${ds.cleanSessions} of ${ds.savedSessions} saved sessions had no distractions`;
    renderHeatmap(st);
    renderStreaks(st);
    renderByTag(st);
    $('stFocusToday').textContent = P.dur(st.focusMs.today);
    $('stFocusWeek').textContent = P.dur(st.focusMs.week);
    $('stFocusAll').textContent = P.dur(st.focusMs.all);
    $('stDoneToday').textContent = st.completed.today;
    $('stDoneWeek').textContent = st.completed.week;
    $('stDoneAll').textContent = st.completed.all;
    const h = st.honesty;
    $('stSkipped').textContent = `${h.skipped.today} · ${h.skipped.all}`;
    $('stAbandoned').textContent = `${h.abandoned.today} · ${h.abandoned.all}`;
    $('stDiscarded').textContent = `${h.discarded.today} · ${h.discarded.all}`;

    const max = Math.max(1, goal, ...st.last7.map((d) => d.count));
    $('weekChart').innerHTML = st.last7.map((d, i) => {
      const day = new Date(d.date + 'T12:00:00').toLocaleDateString([], { weekday: 'short' });
      const hgt = (d.count / max) * 100;
      return `<div class="col ${i === 6 ? 'today' : ''}" title="${d.date}: ${d.count} Pomodoros, ${P.dur(d.focusMs)}, ${d.distractions} distraction${d.distractions === 1 ? '' : 's'}">
        <span class="num">${d.count || ''}</span><div class="bar ${d.count ? '' : 'zero'}" style="height:${d.count ? Math.max(4, hgt * 0.78) : 1}%"></div><span class="day">${day}</span></div>`;
    }).join('');

    $('byMode').innerHTML = `<tr><th>Mode</th><th class="n">Today</th><th class="n">All time</th><th class="n">Focus time</th></tr>` +
      st.byMode.map((m) => `<tr><td><span class="dot" style="background:${m.color}"></span>${P.esc(m.name)}${m.removed ? ' <span class="muted">(removed)</span>' : ''}</td>
        <td class="n">${m.today}</td><td class="n">${m.count}</td><td class="n">${P.dur(m.focusMs)}</td></tr>`).join('');

    const tk = st.tasks;
    $('estSummary').textContent = tk.completed
      ? `${tk.completed} completed${tk.estimated ? ` · estimated ${tk.estimated}, took ${tk.actualForEstimated} Pomodoros` : ''}`
      : '';
    $('taskHistory').innerHTML = tk.history.length
      ? `<tr><th>Task</th><th class="n">Estimated</th><th class="n">Actual</th><th class="n">Difference</th><th>Completed</th></tr>` +
        tk.history.slice(0, 50).map((x) => {
          const diff = x.estimate == null ? '' : x.actual - x.estimate;
          return `<tr><td>${P.esc(x.title)}</td><td class="n">${x.estimate == null ? '—' : x.estimate}</td><td class="n">${x.actual}</td>
            <td class="n">${diff === '' ? '' : diff > 0 ? `+${diff}` : diff}</td><td>${fmtDate(x.doneAt)}</td></tr>`;
        }).join('')
      : '<tr><td class="empty">Tasks you check off will appear here with estimated vs actual Pomodoros.</td></tr>';

    if (!editingRecordId) {
      $('history').innerHTML = st.history.length
        ? `<tr><th>Finished</th><th>Mode</th><th class="n">Focus</th><th>Tag</th><th>Task</th><th class="n" title="Distractions">Distr.</th><th>Note</th><th></th><th></th></tr>` +
          st.history.map((r) => `<tr data-rec="${r.id}"><td>${fmtDate(r.completedAt)}</td><td><span class="dot" style="background:${r.color || '#888'}"></span>${P.esc(r.modeName)}</td>
            <td class="n">${P.dur(r.focusMs)}${r.overtimeMs >= 60000 ? ` <span class="muted">(+${P.dur(r.overtimeMs)})</span>` : ''}</td>
            <td>${tagLabel(r.tagId, r.tagName, r.tagColor)}</td>
            <td>${P.esc(r.taskTitle || '')}</td><td class="n">${r.distractions || ''}</td><td class="note">${P.esc(r.note || '')}</td><td><span class="tag ${r.type}">${r.type}</span></td>
            <td><button class="hist-edit" title="Edit tag and note">✎</button></td></tr>`).join('')
        : '<tr><td class="empty">Finished Pomodoros will show up here.</td></tr>';
    }
  }

  // history: edit a session's tag and note
  let editingRecordId = null;
  $('history').addEventListener('click', (e) => {
    const btn = e.target.closest('.hist-edit');
    if (!btn || editingRecordId) return;
    const tr = btn.closest('tr');
    const r = S.stats.history.find((x) => x.id === tr.dataset.rec);
    if (!r) return;
    editingRecordId = r.id;
    const row = document.createElement('tr');
    row.className = 'edit-row';
    row.innerHTML = `<td colspan="9"><form><select aria-label="Tag">${tagOptions(r.tagId)}</select>
      <input value="${P.esc(r.note || '')}" maxlength="280" placeholder="Note" aria-label="Note">
      <button class="btn small primary">Save</button><button type="button" class="btn small ghost cancel">Cancel</button></form></td>`;
    tr.after(row);
    const form = row.querySelector('form');
    const done = () => { editingRecordId = null; renderStats(); };
    form.querySelector('input').focus();
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const id = editingRecordId;
      editingRecordId = null;
      await send('record-update', { id, tagId: form.querySelector('select').value || null, note: form.querySelector('input').value });
      renderStats();
    });
    form.querySelector('.cancel').addEventListener('click', done);
    form.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') done(); });
  });

  function renderHeatmap(st) {
    const days = st.days;
    const goalMs = (st.dailyFocusGoal || 0) * 60000;
    const maxMs = Math.max(1, ...days.map((d) => d.focusMs));
    // levels: relative to the focus goal when set, otherwise to your best day
    const ref = goalMs || maxMs;
    const level = (ms) => (!ms ? 0 : ms < ref * 0.25 ? 1 : ms < ref * 0.5 ? 2 : ms < ref ? 3 : 4);
    const todayKey = days[days.length - 1].date;
    let html = '';
    ['Mon', '', 'Wed', '', 'Fri', '', ''].forEach((l, i) => { html += `<span class="dl" style="grid-column:1;grid-row:${i + 2}">${l}</span>`; });
    days.forEach((d, i) => {
      const w = Math.floor(i / 7);
      const dow = i % 7;
      const date = new Date(d.date + 'T12:00:00');
      // label a month on the column holding its first Monday
      if (dow === 0 && date.getDate() <= 7 && w < 52) {
        html += `<span class="ml" style="grid-column:${w + 2};grid-row:1">${date.toLocaleDateString([], { month: 'short' })}</span>`;
      }
      const tip = `${date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}: ${d.focusMs ? `${P.dur(d.focusMs)}, ${d.count} Pomodoro${d.count === 1 ? '' : 's'}` : 'no focus'}${d.met ? ' · goal met' : ''}`;
      html += `<span class="c l${level(d.focusMs)} ${d.met ? 'met' : ''} ${d.date === todayKey ? 'today' : ''}" style="grid-column:${w + 2};grid-row:${dow + 2}" title="${tip}"></span>`;
    });
    $('heatmap').innerHTML = html;
    const active = days.filter((d) => d.focusMs > 0);
    const total = active.reduce((a, d) => a + d.focusMs, 0);
    $('heatSummary').textContent = `${active.length} active day${active.length === 1 ? '' : 's'} · ${P.dur(total)} in the last year`;
    const wrap = $('heatmap').parentElement;
    if (!renderHeatmap.scrolled && wrap.scrollWidth > wrap.clientWidth) { wrap.scrollLeft = wrap.scrollWidth; renderHeatmap.scrolled = true; }
  }

  function renderStreaks(st) {
    const sk = st.streaks;
    const s = S.settings;
    $('skCurrent').textContent = `${sk.current} day${sk.current === 1 ? '' : 's'}`;
    $('skLongest').textContent = sk.longest ? `${sk.longest.days} day${sk.longest.days === 1 ? '' : 's'}` : '0 days';
    const fmtD = (k) => new Date(k + 'T12:00:00').toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
    $('skLongestDates').textContent = sk.longest ? (sk.longest.start === sk.longest.end ? fmtD(sk.longest.start) : `${fmtD(sk.longest.start)} – ${fmtD(sk.longest.end)}`) : '';
    $('skGoalDays').textContent = sk.goalDays;
    const max = Math.max(1, ...sk.history.map((r) => r.days));
    $('streakList').innerHTML = sk.history.length
      ? sk.history.map((r) => `<div class="streak-item ${r.current ? 'cur' : ''}"><span>${r.start === r.end ? fmtD(r.start) : `${fmtD(r.start)} – ${fmtD(r.end)}`}${r.current ? ' · now' : ''}</span>
          <div class="sb"><div style="width:${(r.days / max) * 100}%"></div></div><b>${r.days}d</b></div>`).join('')
      : '<div class="empty">Hit your daily goal to start a streak.</div>';
    const parts = [];
    if (s.dailyGoal > 0) parts.push(`${s.dailyGoal} Pomodoro${s.dailyGoal === 1 ? '' : 's'}`);
    if (s.dailyFocusGoal > 0) parts.push(`${P.dur(s.dailyFocusGoal * 60000)} of focus`);
    $('skRule').textContent = parts.length ? `A goal day means saving at least ${parts.join(' and ')}.` : 'No daily goal is set, so any day with a saved Pomodoro counts.';
  }

  function renderByTag(st) {
    const rows = st.byTag;
    const total = rows.reduce((a, r) => a + r.all, 0);
    $('byTag').innerHTML = rows.length
      ? `<tr><th>Tag</th><th class="n">Today</th><th class="n">This week</th><th class="n">All time</th></tr>` +
        rows.map((r) => {
          const tg = P.tag(S, r.tagId);
          const name = tg ? tg.name : r.name;
          const color = tg ? tg.color : r.color;
          const pct = total ? (r.all / total) * 100 : 0;
          return `<tr><td><span class="ttag"><i style="background:${color}"></i>${P.esc(name)}${r.removed ? ' <span class="muted">(removed)</span>' : ''}</span>
            <div class="share" title="${Math.round(pct)}% of all focus time"><div style="width:${pct}%;background:${color}"></div></div></td>
            <td class="n">${P.dur(r.today)}</td><td class="n">${P.dur(r.week)}</td><td class="n">${P.dur(r.all)}${total ? ` <span class="muted">${Math.round(pct)}%</span>` : ''}</td></tr>`;
        }).join('')
      : '<tr><td class="empty">Add tags in Settings, then pick one on the Focus tab before you start.</td></tr>';
  }
  $('resetToday').addEventListener('click', () => { if (confirm("Delete today's saved, discarded and skipped sessions? This can't be undone.")) send('stats-reset-today'); });
  $('resetAll').addEventListener('click', () => { if (confirm("Delete ALL session history and stats? Tasks are kept, but their Pomodoro counts reset. This can't be undone.")) send('stats-reset-all'); });
  $('resetCycle').addEventListener('click', () => send('reset-cycle'));

  /* ------------------------------------------------------------ settings */
  let optionsSig = '';
  function fillSettings() {
    const sig = S.settings.modes.map((m) => m.id + m.name + m.kind).join('|');
    if (sig !== optionsSig) {
      optionsSig = sig;
      qsa('select[data-options]').forEach((sel) => {
        sel.innerHTML = S.settings.modes.filter((m) => m.kind === sel.dataset.options)
          .map((m) => `<option value="${m.id}">${P.esc(m.name)}</option>`).join('');
      });
    }
    qsa('[data-setting]').forEach((el) => {
      if (el === document.activeElement && el.type !== 'checkbox' && el.type !== 'range') return;
      const v = getPath(S.settings, el.dataset.setting);
      if (el.type === 'checkbox') el.checked = !!v;
      else el.value = v;
    });
    $('scaleOut').textContent = `${Number(S.settings.overlay.scale).toFixed(2)}×`;
  }
  const rangeTimers = {};
  qsa('[data-setting]').forEach((el) => {
    const read = () => (el.type === 'checkbox' ? el.checked : el.type === 'number' || el.type === 'range' ? Number(el.value) : el.value);
    if (el.type === 'range') {
      el.addEventListener('input', () => {
        if (el.dataset.setting === 'overlay.scale') $('scaleOut').textContent = `${Number(el.value).toFixed(2)}×`;
        clearTimeout(rangeTimers[el.dataset.setting]);
        rangeTimers[el.dataset.setting] = setTimeout(() => saveSettings(patchFor(el.dataset.setting, read())), 120);
      });
    } else {
      el.addEventListener('change', () => {
        if (el.type === 'number' && el.value === '') return;
        saveSettings(patchFor(el.dataset.setting, read()));
      });
    }
  });
  $('testChime').addEventListener('click', () => P.chime(S ? S.settings.sound.volume : 0.6, 'focus'));

  /* --------------------------------------------------------- modes editor */
  const DEFAULT_COLORS = ['#e5484d', '#8e4ec6', '#30a46c', '#0090ff', '#f5a524', '#12a594'];
  function renderModesEditor() {
    const lim = S.limits;
    $('modesHint').textContent = `Up to ${lim.maxModes} modes. Keys 1–9 switch to the first nine, in this order.`;
    if (!modesDirty) draftModes = JSON.parse(JSON.stringify(S.settings.modes));
    if (modesDirty && $('modesEditor').childElementCount) { updateModesButtons(); return; }
    $('modesEditor').innerHTML = `<div class="mode-row mode-head"><span>Colour</span><span>Name</span><span>Type</span><span>Length</span><span>Order</span><span></span></div>` +
      draftModes.map((m, i) => `<div class="mode-row" data-i="${i}">
        <input type="color" value="${m.color}" data-f="color" aria-label="Colour">
        <input value="${P.esc(m.name)}" maxlength="30" data-f="name" aria-label="Name">
        <select data-f="kind" class="kind" aria-label="Type"><option value="focus" ${m.kind === 'focus' ? 'selected' : ''}>Focus</option><option value="break" ${m.kind === 'break' ? 'selected' : ''}>Break</option></select>
        <span class="min"><input type="number" min="1" max="240" value="${m.minutes}" data-f="minutes" aria-label="Minutes"> min</span>
        <span class="mv"><button class="up" title="Move up" ${i === 0 ? 'disabled' : ''}>↑</button><button class="down" title="Move down" ${i === draftModes.length - 1 ? 'disabled' : ''}>↓</button></span>
        <button class="rm" title="Remove mode" ${draftModes.length <= lim.minModes ? 'disabled' : ''}>✕</button>
      </div>`).join('');
    updateModesButtons();
  }
  function updateModesButtons() {
    const lim = S.limits;
    $('addMode').disabled = draftModes.length >= lim.maxModes;
    $('saveModes').disabled = !modesDirty;
    $('revertModes').disabled = !modesDirty;
    $('modesDirty').textContent = modesDirty ? 'Unsaved changes' : '';
    qsa('#modesEditor .rm').forEach((b) => { b.disabled = draftModes.length <= lim.minModes; });
  }
  $('modesEditor').addEventListener('input', (e) => {
    const row = e.target.closest('.mode-row');
    const f = e.target.dataset.f;
    if (!row || !f) return;
    const m = draftModes[Number(row.dataset.i)];
    m[f] = f === 'minutes' ? Number(e.target.value) : e.target.value;
    modesDirty = true;
    updateModesButtons();
  });
  $('modesEditor').addEventListener('click', (e) => {
    const cls = e.target.classList;
    if (!cls.contains('rm') && !cls.contains('up') && !cls.contains('down')) return;
    const i = Number(e.target.closest('.mode-row').dataset.i);
    if (cls.contains('rm')) draftModes.splice(i, 1);
    else {
      const j = cls.contains('up') ? i - 1 : i + 1;
      [draftModes[i], draftModes[j]] = [draftModes[j], draftModes[i]];
    }
    modesDirty = true;
    $('modesEditor').innerHTML = '';
    renderModesEditor();
  });
  $('addMode').addEventListener('click', () => {
    const used = new Set(draftModes.map((m) => m.color));
    draftModes.push({ name: 'New mode', minutes: 10, kind: 'break', color: DEFAULT_COLORS.find((c) => !used.has(c)) || '#888888' });
    modesDirty = true;
    $('modesEditor').innerHTML = '';
    renderModesEditor();
    const inputs = qsa('#modesEditor [data-f="name"]');
    inputs[inputs.length - 1].select();
  });
  $('revertModes').addEventListener('click', () => { modesDirty = false; $('modesEditor').innerHTML = ''; renderModesEditor(); });
  $('saveModes').addEventListener('click', async () => {
    try {
      await P.saveSettings({ modes: draftModes });
      modesDirty = false;
      $('modesEditor').innerHTML = '';
      renderModesEditor();
      toast('Modes saved');
    } catch (e) { toast(e.message); }
  });

  /* ---------------------------------------------------------- tags editor */
  let tagsSig = '';
  function renderTagsEditor() {
    const tags = S.settings.tags;
    const sig = tags.map((x) => x.id + x.name + x.color).join('|');
    const box = $('tagsEditor');
    if (sig === tagsSig || box.contains(document.activeElement)) return;
    tagsSig = sig;
    box.innerHTML = tags.length
      ? tags.map((x, i) => `<div class="tag-ed-row" data-i="${i}">
          <input type="color" value="${x.color}" data-f="color" aria-label="Colour">
          <input value="${P.esc(x.name)}" maxlength="24" data-f="name" aria-label="Name">
          <button class="rm" title="Remove tag (past sessions keep their tag in stats)">✕</button></div>`).join('')
      : '<div class="muted small">No tags yet.</div>';
  }
  async function saveTags(tags) {
    try { await P.saveSettings({ tags }); tagsSig = ''; } catch (e) { toast(e.message); }
  }
  $('tagsEditor').addEventListener('change', (e) => {
    const row = e.target.closest('.tag-ed-row');
    if (!row || !e.target.dataset.f) return;
    const tags = S.settings.tags.map((x) => ({ ...x }));
    const tg = tags[Number(row.dataset.i)];
    if (e.target.dataset.f === 'name' && !e.target.value.trim()) { e.target.value = tg.name; return; }
    tg[e.target.dataset.f] = e.target.value;
    saveTags(tags);
  });
  $('tagsEditor').addEventListener('click', (e) => {
    if (!e.target.classList.contains('rm')) return;
    const i = Number(e.target.closest('.tag-ed-row').dataset.i);
    const tg = S.settings.tags[i];
    if (!confirm(`Remove the tag "${tg.name}"? Past sessions keep it in your stats.`)) return;
    saveTags(S.settings.tags.filter((_, j) => j !== i));
  });
  $('tagAddForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('tagAddName').value.trim();
    if (!name) return;
    await saveTags([...S.settings.tags, { name, color: $('tagAddColor').value }]);
    $('tagAddName').value = '';
    const used = new Set(S.settings.tags.map((x) => x.color));
    $('tagAddColor').value = DEFAULT_COLORS.find((c) => !used.has(c)) || '#888888';
  });

  /* ---------------------------------------------------------- overlay tab */
  function fitPreview() {
    const box = $('previewBox');
    if (!box.clientWidth) return;
    $('previewFrame').style.transform = `scale(${box.clientWidth / 1920})`;
  }
  if (window.ResizeObserver) new ResizeObserver(fitPreview).observe($('previewBox'));
  window.addEventListener('resize', fitPreview);
  $('urlOverlay').textContent = `${location.origin}/overlay`;
  $('urlControl').textContent = `${location.origin}/control`;
  $('urlFocus').textContent = `${location.origin}/focus`;
  fetch('/api/info').then((r) => r.json()).then((info) => {
    $('btnPower').hidden = !info.canShutdown;
    const local = /^(localhost|127\.|\[::1\])/.test(location.host);
    if (!local) return;
    $('lanInfo').innerHTML = info.lanUrls && info.lanUrls.length
      ? `On a phone, tablet or another PC on your network, open ${info.lanUrls.map((u) => `<code>${P.esc(u)}/focus</code>`).join(' or ')}.`
      : `On a phone, tablet or another PC on your network, replace <code>localhost</code> with this computer's IP address (run <code>ipconfig</code> on Windows), e.g. <code>http://192.168.1.20:${P.esc(location.port || '80')}/focus</code>.`;
  }).catch(() => {});
  qsa('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
    const text = $(b.dataset.copy).textContent;
    try { await navigator.clipboard.writeText(text); toast('Copied'); } catch (_) {
      const r = document.createRange();
      r.selectNodeContents($(b.dataset.copy));
      getSelection().removeAllRanges();
      getSelection().addRange(r);
      toast('Press Ctrl+C to copy');
    }
  }));

  /* --------------------------------------------- stop (downloaded app only) */
  let stopped = false;
  function showStopped() {
    stopped = true;
    $('stopped').hidden = false;
    document.title = 'Stopped · OBS Pomodoro';
  }
  $('btnPower').addEventListener('click', async () => {
    const running = S && (S.timer.status === 'running' || S.timer.status === 'overtime');
    const msg = 'Stop OBS Pomodoro?\n\nThe timer, the OBS overlay and the focus view stop until you open the app again. Your settings and history are saved.'
      + (running ? '\n\nA session is running. Its clock keeps counting while the app is off; pause it first if you want to stop the time.' : '');
    if (!confirm(msg)) return;
    try {
      const r = await fetch('/api/shutdown', { method: 'POST' });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Could not stop the app.');
      showStopped();
    } catch (e) { toast(e.message); }
  });

  /* ------------------------------------------------------------ controls */
  $('btnToggle').addEventListener('click', () => send('toggle'));
  $('btnReset').addEventListener('click', () => send('reset'));
  $('btnSkip').addEventListener('click', () => send('skip'));
  qsa('#adjust button').forEach((b) => b.addEventListener('click', () => send('adjust', { deltaMs: Number(b.dataset.adjust) })));
  $('modeTabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]');
    if (b) send('mode', { modeId: b.dataset.mode });
  });
  $('tagRow').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tag]');
    if (b) send('tag-set', { id: b.dataset.tag || null });
  });
  async function logDistraction() {
    if (!S || !canDistract(S)) return;
    try { await P.send('distraction'); toast('Distraction logged'); } catch (e) { toast(e.message); }
  }
  $('btnDistract').addEventListener('click', logDistraction);
  $('btnUndoDistract').addEventListener('click', () => send('distraction-undo'));

  document.addEventListener('keydown', (e) => {
    if (!S || e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (['input', 'textarea', 'select'].includes(tag) || e.target.isContentEditable) return;
    if (e.code === 'Space') { e.preventDefault(); send('toggle'); }
    else if (e.key === 'r' || e.key === 'R') send('reset');
    else if (e.key === 's' || e.key === 'S' || e.key === 'n' || e.key === 'N') send('skip');
    else if (e.key === 'd' || e.key === 'D') logDistraction();
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (!isFinished(S.timer)) send('adjust', { deltaMs: e.shiftKey ? 300000 : 60000 }); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); if (!isFinished(S.timer)) send('adjust', { deltaMs: e.shiftKey ? -300000 : -60000 }); }
    else if (/^[1-9]$/.test(e.key)) {
      const m = S.settings.modes[Number(e.key) - 1];
      if (m) send('mode', { modeId: m.id });
    }
  });
  ['pointerdown', 'keydown'].forEach((ev) => document.addEventListener(ev, P.unlockAudio, { once: true }));

  /* ------------------------------------------------------------- connect */
  P.connect({
    state(s) { S = s; render(); },
    signal(sig) {
      if (sig.type === 'shutdown') { showStopped(); return; }
      if (!S) return;
      if (sig.type === 'complete' && S.settings.sound.control) P.chime(S.settings.sound.volume, sig.kind);
    },
    status(ok) {
      $('conn').className = 'conn ' + (ok ? 'ok' : 'bad');
      $('connText').textContent = ok ? 'Live' : stopped ? 'Stopped' : 'Reconnecting…';
      if (ok && stopped) { stopped = false; $('stopped').hidden = true; }
    },
  });
  setInterval(tick, 250);
})();
