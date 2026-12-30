'use strict';
/**
 * Pomodoro + OBS overlay — local server.
 * One source of truth: the server holds the timer as timestamps (endTimestamp /
 * overtimeStartedAt). Clients only render; they never count time themselves.
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

const { version: VERSION } = require('./package.json');

// Running as the one-file app (Node single executable)? Then the pages are embedded in the
// program and data goes in the user's app-data folder instead of next to the program.
const SEA = (() => {
  try {
    const sea = require('node:sea');
    return sea.isSea() ? sea : null;
  } catch (_) { return null; }
})();

function appDataDir() {
  const home = os.homedir();
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'OBS Pomodoro');
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'OBS Pomodoro');
  return path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'obs-pomodoro');
}

const PORT = Number(process.env.PORT) || 4545;
const HOST = process.env.HOST || '0.0.0.0'; // all addresses, so phones/tablets on your network can connect
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : SEA ? appDataDir() : path.join(__dirname, 'data');
const LOG_FILE = path.join(DATA_DIR, 'obs-pomodoro.log');

// The downloaded app runs without a window (Windows/macOS), so keep a log in the data folder.
if (SEA) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 1024 * 1024) fs.renameSync(LOG_FILE, LOG_FILE + '.old');
    const util = require('util');
    for (const level of ['log', 'warn', 'error']) {
      const orig = console[level].bind(console);
      console[level] = (...args) => {
        try { fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${util.format(...args)}\n`); } catch (_) { /* ignore */ }
        try { orig(...args); } catch (_) { /* no console attached */ }
      };
    }
  } catch (_) { /* logging is best effort */ }
}
const STATE_FILE = path.join(DATA_DIR, 'state.json'); // timer, tasks, history
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json'); // modes, behaviour, overlay, sound

const MIN_MODES = 2; // at least one focus mode and one break mode
const MAX_MODES = 20;
const ABANDON_THRESHOLD_MS = 60 * 1000; // resets/mode switches after 1 min of focus count as "abandoned"
const MAX_DURATION_MS = 24 * 60 * 60 * 1000;
const MIN_IDLE_MS = 60 * 1000;
const HISTORY_IN_SNAPSHOT = 60;

const uid = () => crypto.randomBytes(6).toString('hex');
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/* ----------------------------------------------------------- settings --- */

function defaultSettings() {
  return {
    modes: [
      { id: 'pomodoro', name: 'Pomodoro', minutes: 25, kind: 'focus', color: '#e5484d' },
      { id: 'deep', name: 'Long Pomodoro', minutes: 50, kind: 'focus', color: '#8e4ec6' },
      { id: 'short', name: 'Short Break', minutes: 5, kind: 'break', color: '#30a46c' },
      { id: 'long', name: 'Long Break', minutes: 15, kind: 'break', color: '#0090ff' },
    ],
    cycle: { focusModeId: 'pomodoro', shortBreakModeId: 'short', longBreakModeId: 'long', longBreakEvery: 4 },
    autoAdvance: false,
    autoStartBreaks: false,
    autoStartFocus: false,
    overtimeEnabled: true,
    reviewMode: 'manual', // manual | auto
    overlayPending: 'badge', // badge | hold | none
    logDiscarded: true,
    dailyGoal: 8,
    dailyFocusGoal: 200, // minutes of saved focus per day (0 = off)
    tags: [
      { id: 'study', name: 'Study', color: '#0090ff' },
      { id: 'work', name: 'Work', color: '#f5a524' },
      { id: 'coding', name: 'Coding', color: '#30a46c' },
    ],
    tasksEnabled: true,
    showTasksInOverlay: true,
    sound: { control: true, overlay: false, volume: 0.6 },
    controlTheme: 'dark',
    overlay: {
      layout: 'card', // card | bar | sidebar
      position: 'bottom-left',
      margin: 48,
      scale: 1,
      theme: 'dark', // dark | light | transparent
      accentMode: 'mode', // mode | custom
      accent: '#ff7a45',
      density: 'expanded', // expanded | compact
      maxTasks: 4,
      widgets: { countdown: true, progress: true, activeTask: true, taskList: false, completedLog: false, dailyBadge: true, goalRing: true },
    },
  };
}

const POSITIONS = ['top-left', 'top-center', 'top-right', 'middle-left', 'center', 'middle-right', 'bottom-left', 'bottom-center', 'bottom-right'];
const bool = (v, d) => (typeof v === 'boolean' ? v : d);
const num = (v, lo, hi, d, int = true) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return d;
  return clamp(int ? Math.round(n) : n, lo, hi);
};
const oneOf = (v, list, d) => (list.includes(v) ? v : d);
const color = (v, d) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : d);
const str = (v, max, d = '') => (typeof v === 'string' ? v.trim().slice(0, max) : d);

class UserError extends Error {}

function sanitizeModes(modes, strict) {
  const fallback = defaultSettings().modes;
  if (!Array.isArray(modes) || modes.length < MIN_MODES || modes.length > MAX_MODES) {
    if (strict) throw new UserError(modes && modes.length > MAX_MODES ? `You can have up to ${MAX_MODES} modes.` : 'Keep at least one focus mode and one break mode.');
    if (modes !== undefined) console.warn(`Settings: "modes" must be a list of ${MIN_MODES}-${MAX_MODES} modes; using the default modes.`);
    return fallback;
  }
  const seen = new Set();
  const out = modes.map((m, i) => {
    let id = typeof m.id === 'string' && /^[\w-]{1,40}$/.test(m.id) ? m.id : uid();
    if (seen.has(id)) id = uid();
    seen.add(id);
    const name = str(m.name, 30) || `Mode ${i + 1}`;
    return {
      id,
      name,
      minutes: num(m.minutes, 1, 240, 25),
      kind: oneOf(m.kind, ['focus', 'break'], 'focus'),
      color: color(m.color, '#e5484d'),
    };
  });
  if (!out.some((m) => m.kind === 'focus') || !out.some((m) => m.kind === 'break')) {
    if (strict) throw new UserError('Keep at least one focus mode and one break mode.');
    console.warn('Settings: keep at least one focus mode and one break mode; using the default modes.');
    return fallback;
  }
  return out;
}

const MAX_TAGS = 30;
function sanitizeTags(tags) {
  if (!Array.isArray(tags)) {
    if (tags !== undefined) console.warn('Settings: "tags" must be a list; using the default tags.');
    return defaultSettings().tags;
  }
  const seen = new Set();
  const out = [];
  for (const t of tags.slice(0, MAX_TAGS)) {
    if (!isObj(t)) continue;
    const name = str(t.name, 24);
    if (!name) continue;
    let id = typeof t.id === 'string' && /^[\w-]{1,40}$/.test(t.id) ? t.id : uid();
    if (seen.has(id)) id = uid();
    seen.add(id);
    out.push({ id, name, color: color(t.color, '#888888') });
  }
  return out;
}

function sanitizeSettings(raw, strict = false) {
  const d = defaultSettings();
  const s = isObj(raw) ? raw : {};
  const modes = sanitizeModes(s.modes, strict);
  const pick = (id, kind) => {
    const m = modes.find((x) => x.id === id && x.kind === kind);
    return (m || modes.find((x) => x.kind === kind)).id;
  };
  const c = isObj(s.cycle) ? s.cycle : {};
  const o = isObj(s.overlay) ? s.overlay : {};
  const w = isObj(o.widgets) ? o.widgets : {};
  const snd = isObj(s.sound) ? s.sound : {};
  return {
    modes,
    cycle: {
      focusModeId: pick(c.focusModeId, 'focus'),
      shortBreakModeId: pick(c.shortBreakModeId, 'break'),
      longBreakModeId: pick(c.longBreakModeId, 'break'),
      longBreakEvery: num(c.longBreakEvery, 0, 12, d.cycle.longBreakEvery),
    },
    autoAdvance: bool(s.autoAdvance, d.autoAdvance),
    autoStartBreaks: bool(s.autoStartBreaks, d.autoStartBreaks),
    autoStartFocus: bool(s.autoStartFocus, d.autoStartFocus),
    overtimeEnabled: bool(s.overtimeEnabled, d.overtimeEnabled),
    reviewMode: oneOf(s.reviewMode, ['manual', 'auto'], d.reviewMode),
    overlayPending: oneOf(s.overlayPending, ['badge', 'hold', 'none'], d.overlayPending),
    logDiscarded: bool(s.logDiscarded, d.logDiscarded),
    dailyGoal: num(s.dailyGoal, 0, 50, d.dailyGoal),
    dailyFocusGoal: num(s.dailyFocusGoal, 0, 1440, d.dailyFocusGoal),
    tags: sanitizeTags(s.tags),
    tasksEnabled: bool(s.tasksEnabled, d.tasksEnabled),
    showTasksInOverlay: bool(s.showTasksInOverlay, d.showTasksInOverlay),
    sound: {
      control: bool(snd.control, d.sound.control),
      overlay: bool(snd.overlay, d.sound.overlay),
      volume: num(snd.volume, 0, 1, d.sound.volume, false),
    },
    controlTheme: oneOf(s.controlTheme, ['dark', 'light'], d.controlTheme),
    overlay: {
      layout: oneOf(o.layout, ['card', 'bar', 'sidebar'], d.overlay.layout),
      position: oneOf(o.position, POSITIONS, d.overlay.position),
      margin: num(o.margin, 0, 400, d.overlay.margin),
      scale: num(o.scale, 0.4, 3, d.overlay.scale, false),
      theme: oneOf(o.theme, ['dark', 'light', 'transparent'], d.overlay.theme),
      accentMode: oneOf(o.accentMode, ['mode', 'custom'], d.overlay.accentMode),
      accent: color(o.accent, d.overlay.accent),
      density: oneOf(o.density, ['expanded', 'compact'], d.overlay.density),
      maxTasks: num(o.maxTasks, 1, 12, d.overlay.maxTasks),
      widgets: Object.fromEntries(Object.keys(d.overlay.widgets).map((k) => [k, bool(w[k], d.overlay.widgets[k])])),
    },
  };
}

function deepMerge(base, patch) {
  if (!isObj(base) || !isObj(patch)) return patch === undefined ? base : patch;
  const out = { ...base };
  for (const k of Object.keys(patch)) out[k] = isObj(base[k]) && isObj(patch[k]) ? deepMerge(base[k], patch[k]) : patch[k];
  return out;
}

/* -------------------------------------------------------------- state --- */

function idleTimer(mode) {
  const ms = mode.minutes * 60000;
  return {
    modeId: mode.id,
    status: 'idle', // idle | running | paused | overtime | complete
    phase: 'countdown', // for paused: countdown | overtime
    durationMs: ms,
    remainingMs: ms,
    endTimestamp: null,
    overtimeStartedAt: null,
    overtimeElapsedMs: 0,
    sessionId: null,
    sessionStartedAt: null,
    taskId: null,
    tagId: null,
    distractions: 0,
    completedAt: null,
  };
}

function defaultState() {
  const settings = defaultSettings();
  return {
    version: 1,
    settings,
    timer: idleTimer(settings.modes[0]),
    cycle: { focusCount: 0, lastFocusModeId: settings.modes[0].id },
    tasks: [],
    archivedTasks: [],
    activeTaskId: null,
    currentTagId: null, // tag given to the next focus session (kept until changed)
    pending: [],
    records: [],
    events: [],
  };
}

let state = defaultState();

function readJsonFile(file) {
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    const backup = file.replace(/\.json$/, `.corrupt-${Date.now()}.json`);
    try { fs.copyFileSync(file, backup); } catch (_) { /* ignore */ }
    console.error(`Could not read ${file} (${err.message}). Saved a copy to ${backup}.`);
    return null;
  }
}

function loadState() {
  const loaded = readJsonFile(STATE_FILE) || {};
  // settings.json wins. If it's missing or unreadable, use the last good copy kept in
  // state.json (older versions stored settings there as "settings").
  const fromFile = readJsonFile(SETTINGS_FILE);
  if (!fromFile && fs.existsSync(SETTINGS_FILE)) console.warn('Using the last good settings saved in state.json.');
  const savedSettings = fromFile || loaded.settingsBackup || loaded.settings || {};
  const base = defaultState();
  const settings = sanitizeSettings(deepMerge(base.settings, savedSettings));
  delete loaded.settings;
  delete loaded.settingsBackup;
  state = {
    ...base,
    ...loaded,
    settings,
    cycle: { ...base.cycle, ...(loaded.cycle || {}) },
    tasks: Array.isArray(loaded.tasks) ? loaded.tasks : [],
    archivedTasks: Array.isArray(loaded.archivedTasks) ? loaded.archivedTasks : [],
    pending: Array.isArray(loaded.pending) ? loaded.pending : [],
    records: Array.isArray(loaded.records) ? loaded.records : [],
    events: Array.isArray(loaded.events) ? loaded.events : [],
  };
  const mode = settings.modes.find((m) => m.id === (loaded.timer || {}).modeId) || settings.modes[0];
  state.timer = { ...idleTimer(mode), ...(loaded.timer || {}), modeId: mode.id };
  // The server may have been off while a timer was running: settle it from its timestamp.
  if (state.timer.status === 'running' && state.timer.endTimestamp <= Date.now()) completeCountdown(state.timer.endTimestamp);
}

function writeFileSafe(file, text) {
  const tmp = `${file}.tmp`;
  try {
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
  } catch (_) {
    fs.writeFileSync(file, text); // e.g. Windows file lock on rename
  }
}

let lastSettingsText = null;
let saveHandle = null;
function persistNow() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const settingsText = `${JSON.stringify(state.settings, null, 2)}\n`;
  if (settingsText !== lastSettingsText) {
    writeFileSafe(SETTINGS_FILE, settingsText);
    lastSettingsText = settingsText;
  }
  const { settings, ...rest } = state;
  // A copy of the last good settings, in case settings.json is hand-edited into broken JSON.
  writeFileSafe(STATE_FILE, JSON.stringify({ ...rest, settingsBackup: settings }, null, 1));
}
function persistSoon() {
  if (saveHandle) return;
  saveHandle = setTimeout(() => {
    saveHandle = null;
    try { persistNow(); } catch (err) { console.error('Save failed:', err.message); }
  }, 200);
}

/** Pick up hand edits to settings.json while the server is running. */
function watchSettingsFile() {
  fs.watchFile(SETTINGS_FILE, { interval: 1500 }, () => {
    let text;
    try { text = fs.readFileSync(SETTINGS_FILE, 'utf8'); } catch (_) { return; }
    if (text === lastSettingsText) return; // our own write
    try {
      updateSettings(JSON.parse(text), { replace: true });
      lastSettingsText = null; // rewrite it tidied up
      commit();
      console.log('Applied changes from settings.json');
    } catch (err) {
      lastSettingsText = text; // don't retry until it changes again
      console.error(`settings.json was not applied: ${err.message}`);
    }
  });
}

/* ------------------------------------------------------------- helpers --- */

const getMode = (id) => state.settings.modes.find((m) => m.id === id);
const curMode = () => getMode(state.timer.modeId) || state.settings.modes[0];
const firstOfKind = (kind) => state.settings.modes.find((m) => m.kind === kind);
const findTask = (id) => id && (state.tasks.find((t) => t.id === id) || state.archivedTasks.find((t) => t.id === id));
const getTag = (id) => (id ? state.settings.tags.find((t) => t.id === id) : null);
const tagFields = (id) => {
  const tag = getTag(id);
  return { tagId: tag ? tag.id : null, tagName: tag ? tag.name : null, tagColor: tag ? tag.color : null };
};
function checkTagId(id) {
  if (id === null || id === undefined || id === '') return null;
  if (!getTag(id)) throw new UserError('Unknown tag.');
  return id;
}
/** Apply a change to the current session's record, whether it's pending review or already saved. */
function syncSessionRecord(sessionId, fn) {
  if (!sessionId) return;
  for (const rec of [state.pending.find((p) => p.id === sessionId), state.records.find((r) => r.id === sessionId)]) if (rec) fn(rec);
}
const inCountdownSession = (t) => !!t.sessionId && (t.status === 'running' || (t.status === 'paused' && t.phase === 'countdown'));
const inOvertime = (t) => t.status === 'overtime' || (t.status === 'paused' && t.phase === 'overtime');
const isFinished = (t) => inOvertime(t) || t.status === 'complete';

function countdownElapsed(t, now) {
  if (t.status === 'running') return t.durationMs - Math.max(0, t.endTimestamp - now);
  if (t.status === 'paused' && t.phase === 'countdown') return t.durationMs - t.remainingMs;
  return 0;
}
function overtimeOf(t, now) {
  if (t.status === 'overtime') return Math.max(0, now - t.overtimeStartedAt);
  if (t.status === 'paused' && t.phase === 'overtime') return t.overtimeElapsedMs;
  return 0;
}

function logEvent(type, now) {
  const t = state.timer;
  const m = curMode();
  const task = findTask(t.taskId);
  state.events.push({
    id: uid(), type, kind: m.kind, modeId: m.id, modeName: m.name, at: now, sessionId: t.sessionId,
    elapsedMs: Math.max(0, countdownElapsed(t, now)), taskTitle: task ? task.title : null,
  });
}

/** Leaving a countdown early: log skip / abandon so totals stay honest. */
function leaveCountdown(reason, now) {
  const t = state.timer;
  if (!inCountdownSession(t)) return;
  if (reason === 'skipped') logEvent('skipped', now);
  else if (countdownElapsed(t, now) >= ABANDON_THRESHOLD_MS) logEvent('abandoned', now);
}

/** Closing a finished session (overtime/complete): attach overtime to its record. */
function closeFinished(now) {
  const t = state.timer;
  if (!isFinished(t) || !t.sessionId) return;
  const ot = overtimeOf(t, now);
  for (const rec of [state.pending.find((p) => p.id === t.sessionId), state.records.find((r) => r.id === t.sessionId)]) {
    if (rec) { rec.overtimeMs = ot; rec.focusMs = rec.plannedMs + ot; }
  }
}

function loadMode(id, { start = false } = {}) {
  const m = getMode(id) || state.settings.modes[0];
  state.timer = idleTimer(m);
  if (m.kind === 'focus') state.cycle.lastFocusModeId = m.id;
  if (start) startTimer(Date.now());
}

function nextModeId(from) {
  const s = state.settings;
  if (from.kind === 'focus') {
    const every = s.cycle.longBreakEvery;
    const n = state.cycle.focusCount;
    const id = every > 0 && n > 0 && n % every === 0 ? s.cycle.longBreakModeId : s.cycle.shortBreakModeId;
    return (getMode(id) || firstOfKind('break')).id;
  }
  const last = getMode(state.cycle.lastFocusModeId);
  return (last && last.kind === 'focus' ? last : getMode(s.cycle.focusModeId) || firstOfKind('focus')).id;
}
const autoStartFor = (modeId) => (getMode(modeId).kind === 'break' ? state.settings.autoStartBreaks : state.settings.autoStartFocus);

function goNext(start) {
  const id = nextModeId(curMode());
  loadMode(id, { start: start === undefined ? autoStartFor(id) : start });
}

function startTimer(now) {
  const t = state.timer;
  if (t.status === 'paused' && t.phase === 'overtime') {
    t.overtimeStartedAt = now - t.overtimeElapsedMs;
    t.status = 'overtime';
    return;
  }
  if (!(t.status === 'idle' || t.status === 'paused')) return;
  if (!t.sessionId) {
    t.sessionId = uid();
    t.sessionStartedAt = now;
    const active = curMode().kind === 'focus' && state.settings.tasksEnabled && state.tasks.find((x) => x.id === state.activeTaskId && !x.done);
    t.taskId = active ? active.id : null;
    t.tagId = curMode().kind === 'focus' && getTag(state.currentTagId) ? state.currentTagId : null;
    t.distractions = 0;
  }
  t.endTimestamp = now + t.remainingMs;
  t.status = 'running';
  t.phase = 'countdown';
}

function pauseTimer(now) {
  const t = state.timer;
  if (t.status === 'running') {
    t.remainingMs = Math.max(0, t.endTimestamp - now);
    t.endTimestamp = null;
    t.status = 'paused';
    t.phase = 'countdown';
  } else if (t.status === 'overtime') {
    t.overtimeElapsedMs = Math.max(0, now - t.overtimeStartedAt);
    t.status = 'paused';
    t.phase = 'overtime';
  }
}

function saveRecord(base, type) {
  const rec = { ...base, type, savedAt: Date.now() };
  state.records.push(rec);
  if (type === 'saved' && rec.taskId) {
    const task = findTask(rec.taskId);
    if (task) task.actual = (task.actual || 0) + 1;
  }
  return rec;
}

function completeCountdown(at) {
  const t = state.timer;
  const s = state.settings;
  const m = curMode();
  t.completedAt = at;
  t.remainingMs = 0;
  t.endTimestamp = at;
  let celebrate = true;
  let pending = false;
  if (m.kind === 'focus') {
    state.cycle.focusCount += 1;
    const task = findTask(t.taskId);
    const base = {
      id: t.sessionId || uid(), modeId: m.id, modeName: m.name, kind: 'focus', color: m.color,
      plannedMs: t.durationMs, overtimeMs: 0, focusMs: t.durationMs,
      startedAt: t.sessionStartedAt || at - t.durationMs, completedAt: at,
      taskId: task ? task.id : null, taskTitle: task ? task.title : null, note: '',
      ...tagFields(t.tagId), distractions: t.distractions || 0,
    };
    t.sessionId = base.id;
    if (s.reviewMode === 'auto') saveRecord(base, 'saved');
    else {
      state.pending.push(base);
      pending = true;
      if (s.overlayPending === 'hold') celebrate = false;
    }
  }
  signal('complete', { kind: m.kind, modeName: m.name, color: m.color, celebrate, pending });
  if (s.autoAdvance) return goNext();
  if (s.overtimeEnabled) {
    t.status = 'overtime';
    t.phase = 'overtime';
    t.overtimeStartedAt = at;
    t.overtimeElapsedMs = 0;
  } else {
    t.status = 'complete';
  }
}

/* ------------------------------------------------------------ commands --- */

function adjust(delta, now) {
  const t = state.timer;
  if (isFinished(t)) throw new UserError('This session has already finished.');
  if (t.status === 'idle') {
    const v = clamp(t.remainingMs + delta, MIN_IDLE_MS, MAX_DURATION_MS);
    t.remainingMs = v;
    t.durationMs = v;
  } else if (t.status === 'paused') {
    const v = clamp(t.remainingMs + delta, 1000, MAX_DURATION_MS);
    t.durationMs += v - t.remainingMs;
    t.remainingMs = v;
  } else if (t.status === 'running') {
    const rem = Math.max(0, t.endTimestamp - now);
    const v = Math.min(MAX_DURATION_MS, rem + delta);
    if (v <= 0) {
      t.durationMs -= rem;
      completeCountdown(now);
    } else {
      t.durationMs += v - rem;
      t.endTimestamp = now + v;
    }
  }
}

function decide(id, decision, note, now, tagId) {
  const idx = state.pending.findIndex((p) => p.id === id);
  if (idx < 0) throw new UserError('That session was already reviewed.');
  const t = state.timer;
  const tag = tagId === undefined ? undefined : checkTagId(tagId);
  const isCurrent = t.sessionId === id && isFinished(t);
  if (isCurrent) closeFinished(now);
  const [p] = state.pending.splice(idx, 1);
  if (note !== undefined) p.note = str(note, 280);
  if (tag !== undefined) Object.assign(p, tagFields(tag));
  if (decision === 'save') {
    saveRecord(p, 'saved');
    if (state.settings.overlayPending === 'hold') signal('celebrate', { kind: 'focus', modeName: p.modeName, color: p.color });
  } else {
    if (state.settings.logDiscarded) saveRecord(p, 'discarded');
    signal('dismiss', {});
  }
  if (isCurrent) goNext();
}

function taskCmd(action, b, now) {
  const tasks = state.tasks;
  const find = () => {
    const task = tasks.find((x) => x.id === b.id);
    if (!task) throw new UserError('Task not found.');
    return task;
  };
  const estimate = (v) => (v === null || v === '' || v === undefined ? null : num(v, 0, 99, null));
  switch (action) {
    case 'task-add': {
      const title = str(b.title, 120);
      if (!title) throw new UserError('Give the task a name.');
      const task = { id: uid(), title, estimate: estimate(b.estimate), actual: 0, done: false, createdAt: now, doneAt: null };
      tasks.push(task);
      if (!state.activeTaskId || !tasks.some((x) => x.id === state.activeTaskId && !x.done)) state.activeTaskId = task.id;
      break;
    }
    case 'task-update': {
      const task = find();
      if (b.title !== undefined) task.title = str(b.title, 120) || task.title;
      if (b.estimate !== undefined) task.estimate = estimate(b.estimate);
      if (b.actual !== undefined) task.actual = num(b.actual, 0, 999, task.actual);
      if (typeof b.done === 'boolean' && b.done !== task.done) {
        task.done = b.done;
        task.doneAt = b.done ? now : null;
        if (b.done && state.activeTaskId === task.id) {
          const next = tasks.find((x) => !x.done);
          state.activeTaskId = next ? next.id : null;
        }
      }
      break;
    }
    case 'task-delete':
      find();
      state.tasks = tasks.filter((x) => x.id !== b.id);
      if (state.activeTaskId === b.id) state.activeTaskId = (state.tasks.find((x) => !x.done) || {}).id || null;
      break;
    case 'task-reorder': {
      if (!Array.isArray(b.ids)) throw new UserError('Bad order.');
      const pos = new Map(b.ids.map((id, i) => [id, i]));
      tasks.sort((a, c) => (pos.get(a.id) ?? 1e9) - (pos.get(c.id) ?? 1e9));
      break;
    }
    case 'task-active':
      if (b.id === null) state.activeTaskId = null;
      else {
        const task = find();
        if (task.done) throw new UserError('That task is already done.');
        state.activeTaskId = task.id;
      }
      break;
    case 'task-clear-done':
      state.archivedTasks.push(...tasks.filter((x) => x.done));
      state.tasks = tasks.filter((x) => !x.done);
      break;
    default:
      return false;
  }
  return true;
}

function runCommand(b) {
  const now = Date.now();
  const t = state.timer;
  const action = b && b.action;
  switch (action) {
    case 'toggle':
      if (t.status === 'running' || t.status === 'overtime') pauseTimer(now);
      else if (t.status === 'complete') { closeFinished(now); goNext(true); }
      else startTimer(now);
      break;
    case 'start':
      if (t.status === 'complete') { closeFinished(now); goNext(true); } else startTimer(now);
      break;
    case 'pause':
      pauseTimer(now);
      break;
    case 'reset':
      leaveCountdown('abandoned', now);
      closeFinished(now);
      loadMode(t.modeId);
      break;
    case 'skip':
      if (isFinished(t)) { closeFinished(now); goNext(); } else {
        leaveCountdown('skipped', now);
        goNext(state.settings.autoAdvance ? undefined : false);
      }
      break;
    case 'finish':
      if (!isFinished(t)) throw new UserError('Nothing to finish yet.');
      closeFinished(now);
      goNext();
      break;
    case 'mode': {
      if (!getMode(b.modeId)) throw new UserError('Unknown mode.');
      if (b.modeId === t.modeId && t.status === 'idle') break;
      leaveCountdown('abandoned', now);
      closeFinished(now);
      loadMode(b.modeId);
      break;
    }
    case 'adjust':
      adjust(num(b.deltaMs, -MAX_DURATION_MS, MAX_DURATION_MS, 0), now);
      break;
    case 'review':
      decide(b.id, b.decision === 'save' ? 'save' : 'discard', b.note, now, b.tagId);
      break;
    case 'distraction': {
      if (curMode().kind !== 'focus' || !t.sessionId || !(inCountdownSession(t) || inOvertime(t))) throw new UserError('Start a focus session first.');
      t.distractions = (t.distractions || 0) + 1;
      logEvent('distraction', now);
      syncSessionRecord(t.sessionId, (rec) => { rec.distractions = t.distractions; });
      break;
    }
    case 'distraction-undo': {
      if (!t.sessionId || !t.distractions) throw new UserError('Nothing to undo.');
      t.distractions -= 1;
      for (let i = state.events.length - 1; i >= 0; i -= 1) {
        const e = state.events[i];
        if (e.type === 'distraction' && e.sessionId === t.sessionId) { state.events.splice(i, 1); break; }
      }
      syncSessionRecord(t.sessionId, (rec) => { rec.distractions = t.distractions; });
      break;
    }
    case 'tag-set': {
      const id = checkTagId(b.id);
      state.currentTagId = id;
      if (t.sessionId && curMode().kind === 'focus') {
        t.tagId = id;
        syncSessionRecord(t.sessionId, (rec) => Object.assign(rec, tagFields(id)));
      }
      break;
    }
    case 'record-update': {
      const rec = state.records.find((r) => r.id === b.id) || state.pending.find((p) => p.id === b.id);
      if (!rec) throw new UserError('Session not found.');
      if (b.tagId !== undefined) Object.assign(rec, tagFields(checkTagId(b.tagId)));
      if (b.note !== undefined) rec.note = str(b.note, 280);
      break;
    }
    case 'reset-cycle':
      state.cycle.focusCount = 0;
      break;
    case 'stats-reset-today': {
      const start = startOfDay(now);
      state.records = state.records.filter((r) => r.completedAt < start);
      state.events = state.events.filter((e) => e.at < start);
      break;
    }
    case 'stats-reset-all':
      state.records = [];
      state.events = [];
      state.cycle.focusCount = 0;
      for (const task of [...state.tasks, ...state.archivedTasks]) task.actual = 0;
      state.archivedTasks = [];
      break;
    default:
      if (!taskCmd(action, b, now)) throw new UserError(`Unknown action "${action}".`);
  }
}

function updateSettings(patch, { replace = false } = {}) {
  if (!isObj(patch)) throw new UserError('Bad settings.');
  const prev = state.settings;
  const next = sanitizeSettings(deepMerge(replace ? defaultSettings() : prev, patch), true);
  state.settings = next;
  const t = state.timer;
  const now = Date.now();
  const m = getMode(t.modeId);
  if (!m) {
    leaveCountdown('abandoned', now);
    closeFinished(now);
    loadMode(next.cycle.focusModeId);
  } else {
    const old = prev.modes.find((x) => x.id === m.id);
    if (t.status === 'idle' && old && old.minutes !== m.minutes) loadMode(m.id);
  }
  if (state.currentTagId && !getTag(state.currentTagId)) state.currentTagId = null;
  if (state.timer.tagId && !getTag(state.timer.tagId)) state.timer.tagId = null;
}

/* --------------------------------------------------------------- stats --- */

const pad = (n) => String(n).padStart(2, '0');
function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function startOfDay(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
function startOfWeek(ts) {
  const d = new Date(startOfDay(ts));
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // Monday
  return d.getTime();
}
function addDays(ts, n) {
  const d = new Date(ts);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

function computeStats(now) {
  const s = state.settings;
  const today = startOfDay(now);
  const week = startOfWeek(now);
  const saved = state.records.filter((r) => r.type === 'saved');
  const discarded = state.records.filter((r) => r.type === 'discarded');
  const sumFocus = (arr) => arr.reduce((a, r) => a + (r.focusMs || 0), 0);
  const savedToday = saved.filter((r) => r.completedAt >= today);
  const savedWeek = saved.filter((r) => r.completedAt >= week);

  const perDay = new Map();
  for (const r of saved) {
    const k = dayKey(r.completedAt);
    const v = perDay.get(k) || { count: 0, focusMs: 0 };
    v.count += 1;
    v.focusMs += r.focusMs || 0;
    perDay.set(k, v);
  }
  // A "goal day" meets every daily goal that is switched on (Pomodoros and/or focus minutes).
  // With both goals off, any day with a saved Pomodoro counts.
  const goalMs = s.dailyFocusGoal * 60000;
  const anyGoal = s.dailyGoal > 0 || goalMs > 0;
  const metDay = (v) => !!v && (anyGoal ? (s.dailyGoal <= 0 || v.count >= s.dailyGoal) && (goalMs <= 0 || v.focusMs >= goalMs) : v.count > 0);
  const metOn = (ts) => metDay(perDay.get(dayKey(ts)));

  let streak = 0;
  {
    let d = metOn(today) ? today : addDays(today, -1);
    while (metOn(d) && streak < 3650) { streak += 1; d = addDays(d, -1); }
  }

  // streak history: every run of consecutive goal days
  const runs = [];
  if (saved.length) {
    let run = null;
    const first = saved.reduce((a, r) => Math.min(a, r.completedAt), Infinity);
    for (let d = startOfDay(first); d <= today; d = addDays(d, 1)) {
      if (metOn(d)) {
        if (run) { run.end = dayKey(d); run.days += 1; } else { run = { start: dayKey(d), end: dayKey(d), days: 1 }; runs.push(run); }
      } else run = null;
    }
  }
  const yesterdayKey = dayKey(addDays(today, -1));
  for (const r of runs) r.current = r.end === dayKey(today) || (r.end === yesterdayKey && !metOn(today));
  const longest = runs.reduce((best, r) => (!best || r.days >= best.days ? r : best), null);

  // heatmap: the last 53 weeks, Monday-first columns
  const days = [];
  for (let d = addDays(startOfWeek(today), -52 * 7); d <= today; d = addDays(d, 1)) {
    const v = perDay.get(dayKey(d));
    days.push({ date: dayKey(d), count: v ? v.count : 0, focusMs: v ? v.focusMs : 0, met: metDay(v) });
  }

  // tags
  const byTag = new Map();
  for (const tg of s.tags) byTag.set(tg.id, { tagId: tg.id, name: tg.name, color: tg.color, count: 0, today: 0, week: 0, all: 0 });
  for (const r of saved) {
    const key = r.tagId || '';
    if (!byTag.has(key)) {
      byTag.set(key, key
        ? { tagId: key, name: r.tagName || 'Removed tag', color: r.tagColor || '#888888', count: 0, today: 0, week: 0, all: 0, removed: true }
        : { tagId: null, name: 'No tag', color: '#6b7280', count: 0, today: 0, week: 0, all: 0, untagged: true });
    }
    const v = byTag.get(key);
    const ms = r.focusMs || 0;
    v.count += 1;
    v.all += ms;
    if (r.completedAt >= week) v.week += ms;
    if (r.completedAt >= today) v.today += ms;
  }

  // distractions
  const dEv = state.events.filter((e) => e.type === 'distraction');
  const dSaved = saved.reduce((a, r) => a + (r.distractions || 0), 0);
  const dDay = new Map();
  for (const e of dEv) dDay.set(dayKey(e.at), (dDay.get(dayKey(e.at)) || 0) + 1);

  const byMode = new Map();
  for (const m of s.modes.filter((x) => x.kind === 'focus')) byMode.set(m.id, { modeId: m.id, name: m.name, color: m.color, count: 0, today: 0, focusMs: 0 });
  for (const r of saved) {
    if (!byMode.has(r.modeId)) byMode.set(r.modeId, { modeId: r.modeId, name: r.modeName, color: r.color || '#888888', count: 0, today: 0, focusMs: 0, removed: true });
    const v = byMode.get(r.modeId);
    v.count += 1;
    v.focusMs += r.focusMs || 0;
    if (r.completedAt >= today) v.today += 1;
  }

  const last7 = [];
  for (let i = 6; i >= 0; i -= 1) {
    const ts = addDays(today, -i);
    const v = perDay.get(dayKey(ts)) || { count: 0, focusMs: 0 };
    last7.push({ date: dayKey(ts), count: v.count, focusMs: v.focusMs, distractions: dDay.get(dayKey(ts)) || 0 });
  }

  const focusEvents = state.events.filter((e) => e.kind === 'focus');
  const countEv = (type, since = 0) => focusEvents.filter((e) => e.type === type && e.at >= since).length;

  const allTasks = [...state.tasks, ...state.archivedTasks];
  const done = allTasks.filter((x) => x.done).sort((a, b) => b.doneAt - a.doneAt);
  const withEst = done.filter((x) => x.estimate !== null && x.estimate !== undefined);

  return {
    dailyGoal: s.dailyGoal,
    dailyFocusGoal: s.dailyFocusGoal,
    completed: { today: savedToday.length, week: savedWeek.length, all: saved.length },
    focusMs: { today: sumFocus(savedToday), week: sumFocus(savedWeek), all: sumFocus(saved) },
    streak,
    streaks: {
      current: streak,
      longest: longest ? { start: longest.start, end: longest.end, days: longest.days } : null,
      goalDays: runs.reduce((a, r) => a + r.days, 0),
      history: runs.slice(-10).reverse(),
    },
    days,
    byMode: [...byMode.values()],
    byTag: [...byTag.values()].filter((v) => !v.untagged || v.count),
    distractions: {
      today: dEv.filter((e) => e.at >= today).length,
      week: dEv.filter((e) => e.at >= week).length,
      all: dEv.length,
      perSession: saved.length ? dSaved / saved.length : 0,
      perHour: sumFocus(saved) ? dSaved / (sumFocus(saved) / 3600000) : 0,
      cleanSessions: saved.filter((r) => !r.distractions).length,
      savedSessions: saved.length,
    },
    last7,
    honesty: {
      skipped: { today: countEv('skipped', today), all: countEv('skipped') },
      abandoned: { today: countEv('abandoned', today), all: countEv('abandoned') },
      discarded: { today: discarded.filter((r) => r.completedAt >= today).length, all: discarded.length },
      breaksSkipped: state.events.filter((e) => e.kind === 'break' && e.type === 'skipped').length,
    },
    tasks: {
      completed: done.length,
      completedToday: done.filter((x) => x.doneAt >= today).length,
      estimated: withEst.reduce((a, x) => a + x.estimate, 0),
      actualForEstimated: withEst.reduce((a, x) => a + (x.actual || 0), 0),
      history: done.slice(0, 100).map((x) => ({ id: x.id, title: x.title, estimate: x.estimate, actual: x.actual || 0, doneAt: x.doneAt })),
    },
    history: state.records.slice(-HISTORY_IN_SNAPSHOT).reverse(),
    recentEvents: state.events.slice(-20).reverse(),
  };
}

/* ------------------------------------------------------------ realtime --- */

const clients = new Set();
function snapshot() {
  const now = Date.now();
  return {
    serverNow: now,
    settings: state.settings,
    timer: state.timer,
    cycle: state.cycle,
    tasks: state.tasks,
    activeTaskId: state.activeTaskId,
    currentTagId: getTag(state.currentTagId) ? state.currentTagId : null,
    pending: state.pending,
    stats: computeStats(now),
    limits: { minModes: MIN_MODES, maxModes: MAX_MODES },
  };
}
function sendAll(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(msg);
}
function broadcast() { sendAll('state', snapshot()); }
function signal(type, data) { sendAll('signal', { type, at: Date.now(), ...data }); }

let tickHandle = null;
function schedule() {
  clearTimeout(tickHandle);
  const t = state.timer;
  if (t.status !== 'running') return;
  const ms = Math.max(0, t.endTimestamp - Date.now());
  tickHandle = setTimeout(checkTimer, Math.min(ms + 5, 2 ** 31 - 1));
}
function checkTimer() {
  const t = state.timer;
  if (t.status === 'running' && Date.now() >= t.endTimestamp) {
    completeCountdown(t.endTimestamp);
    commit();
  } else schedule();
}
function commit() {
  persistSoon();
  schedule();
  broadcast();
}

/* ---------------------------------------------------------------- http --- */

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '256kb' }));
const noStore = (res) => res.set('Cache-Control', 'no-store, must-revalidate');

// Files under public/: from disk normally, from inside the program in the one-file app.
const embedded = new Map();
if (SEA) {
  for (const key of SEA.getAssetKeys()) {
    if (key.startsWith('public/')) embedded.set(key.slice('public'.length), Buffer.from(SEA.getAsset(key)));
  }
}
function sendPublic(res, rel) {
  noStore(res);
  if (!SEA) return res.sendFile(path.join(__dirname, 'public', rel));
  const buf = embedded.get('/' + rel);
  if (!buf) return res.status(404).end();
  res.type(path.extname(rel)).send(buf);
}
const page = (file) => (req, res) => sendPublic(res, file);

app.get('/', (req, res) => res.redirect('/control'));
app.get('/favicon.ico', (req, res) => res.status(204).end());
app.get('/control', page('control.html'));
app.get('/overlay', page('overlay.html'));
app.get('/focus', page('focus.html'));
if (SEA) {
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    let rel;
    try { rel = decodeURIComponent(req.path).replace(/^\/+/, ''); } catch (_) { return next(); }
    return embedded.has('/' + rel) ? sendPublic(res, rel) : next();
  });
} else {
  app.use(express.static(path.join(__dirname, 'public'), { etag: false, lastModified: false, setHeaders: noStore }));
}

app.get('/events', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 1500\n\n');
  clients.add(res);
  res.write(`event: state\ndata: ${JSON.stringify(snapshot())}\n\n`);
  req.on('close', () => clients.delete(res));
});

app.get('/api/state', (req, res) => { noStore(res); res.json(snapshot()); });

function lanUrls() {
  if (fs.existsSync('/.dockerenv')) return []; // container addresses are useless to other devices
  return Object.values(os.networkInterfaces()).flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal)
    .map((a) => `http://${a.address}:${PORT}`);
}
app.get('/api/info', (req, res) => {
  noStore(res);
  res.json({ version: VERSION, app: !!SEA, canShutdown: !!SEA, lanUrls: HOST === '0.0.0.0' || HOST === '::' ? lanUrls() : [] });
});

// Downloaded app only: stop it from the control panel (it has no window to close).
// Not offered under Docker or npm start, where the container or terminal manages the process.
app.post('/api/shutdown', (req, res) => {
  if (!SEA) return res.status(404).json({ error: 'Not available here.' });
  res.json({ ok: true });
  console.log('Stopped from the control panel.');
  signal('shutdown', {});
  setTimeout(shutdown, 300);
});

const handle = (fn) => (req, res) => {
  try {
    fn(req.body || {});
    commit();
    res.json({ ok: true });
  } catch (err) {
    if (!(err instanceof UserError)) console.error(err);
    res.status(400).json({ error: err instanceof UserError ? err.message : 'Something went wrong.' });
  }
};
app.post('/api/cmd', handle((b) => runCommand(b)));
app.post('/api/settings', handle((b) => updateSettings(b)));

app.get('/api/export.json', (req, res) => {
  res.set('Content-Disposition', `attachment; filename="pomodoro-export-${dayKey(Date.now())}.json"`);
  res.json({ exportedAt: new Date().toISOString(), ...state });
});

app.get('/api/export.csv', (req, res) => {
  const iso = (ts) => (ts ? new Date(ts).toISOString() : '');
  const min = (ms) => (ms ? (ms / 60000).toFixed(2) : '0');
  const q = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = [['type', 'mode', 'kind', 'started_at', 'completed_at', 'planned_min', 'overtime_min', 'focus_min', 'task', 'tag', 'distractions', 'note']];
  const tagName = (r) => (r.tagId ? (getTag(r.tagId) || {}).name || r.tagName : '');
  for (const r of state.records) rows.push([r.type, r.modeName, r.kind, iso(r.startedAt), iso(r.completedAt), min(r.plannedMs), min(r.overtimeMs), min(r.focusMs), r.taskTitle, tagName(r), r.distractions || 0, r.note]);
  for (const e of state.events) rows.push([e.type, e.modeName, e.kind, '', iso(e.at), '', '', min(e.elapsedMs), e.taskTitle, '', '', '']);
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="pomodoro-history-${dayKey(Date.now())}.csv"`);
  res.send(rows.map((r) => r.map(q).join(',')).join('\r\n'));
});

/* --------------------------------------------------------------- start --- */

/** Open a page in the default browser (one-file app only; set NO_BROWSER=1 to skip). */
function openBrowser(url) {
  if (!SEA || process.env.NO_BROWSER) return;
  const { spawn } = require('child_process');
  const [cmd, args] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => console.log(`  Open ${url} in your browser.`));
    child.unref();
  } catch (_) { console.log(`  Open ${url} in your browser.`); }
}

/** Show a message box (downloaded app only: it has no window to print into). */
function tellUser(message) {
  if (!SEA) return;
  const { spawnSync } = require('child_process');
  try {
    if (process.platform === 'win32') {
      const ps = `Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show('${message.replace(/'/g, "''")}', 'OBS Pomodoro') | Out-Null`;
      spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps], { windowsHide: true, timeout: 10 * 60000 });
    } else if (process.platform === 'darwin') {
      const q = (s) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      spawnSync('osascript', ['-e', `display alert "OBS Pomodoro" message "${q(message)}"`], { timeout: 10 * 60000 });
    } else if (!process.stdout.isTTY) {
      spawnSync('zenity', ['--info', '--title=OBS Pomodoro', `--text=${message}`], { timeout: 10 * 60000 });
    }
  } catch (_) { /* the message is in the log either way */ }
}

/** Stop because something is wrong: log it, and in the downloaded app show it in a message box. */
function failAndExit(message) {
  console.error(message);
  tellUser(`${message}\n\nDetails are in ${LOG_FILE}`);
  process.exit(1);
}

/** Is OBS Pomodoro already running on this port? */
function alreadyRunning() {
  return new Promise((resolve) => {
    const req = require('http').get({ host: '127.0.0.1', port: PORT, path: '/api/info', timeout: 1500 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

function shutdown() {
  try { persistNow(); } catch (_) { /* ignore */ }
  process.exit(0);
}

async function main() {
  const controlUrl = `http://localhost:${PORT}/control`;
  if (SEA && (await alreadyRunning())) {
    console.log(`\n  OBS Pomodoro is already running. Opening ${controlUrl}\n`);
    openBrowser(controlUrl);
    setTimeout(() => process.exit(0), 2500);
    return;
  }
  if (SEA) {
    process.on('uncaughtException', (err) => {
      console.error('Something went wrong:', err && err.stack ? err.stack : err);
      try { persistNow(); } catch (_) { /* ignore */ }
      failAndExit(`OBS Pomodoro hit an error and stopped: ${err && err.message ? err.message : err}`);
    });
  }

  loadState();
  persistNow(); // creates settings.json on first run / after upgrading
  watchSettingsFile();
  schedule();
  setInterval(checkTimer, 1000); // watchdog: covers sleep/wake and timer drift
  setInterval(() => sendAll('clock', { serverNow: Date.now() }), 10000);
  setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 15000);
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('SIGHUP', shutdown); // Windows: the console window was closed

  const server = app.listen(PORT, HOST, () => {
    const all = HOST === '0.0.0.0' || HOST === '::';
    const shown = all ? 'localhost' : HOST;
    console.log(`\n  OBS Pomodoro ${VERSION} is running\n`);
    console.log(`  Control panel : http://${shown}:${PORT}/control`);
    console.log(`  OBS overlay   : http://${shown}:${PORT}/overlay`);
    console.log(`  Focus view    : http://${shown}:${PORT}/focus`);
    if (all) {
      const urls = lanUrls();
      if (urls.length) for (const u of urls) console.log(`  On your network: ${u}/focus`);
      else console.log(`\n  Other devices : http://<this computer's IP>:${PORT}/focus  (find the IP with ipconfig on the host)`);
    }
    console.log(`  Settings      : ${SETTINGS_FILE}`);
    console.log(`  Timer & stats : ${STATE_FILE}\n`);
    if (SEA) {
      console.log('  To stop OBS Pomodoro, use the power button in the control panel.\n');
      openBrowser(controlUrl);
    } else console.log('  Press Ctrl+C to stop.\n');
  });
  server.on('error', (err) => {
    if (!SEA) {
      console.error(err.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Try: PORT=4546 npm start` : err);
      process.exit(1);
    }
    failAndExit(err.code === 'EADDRINUSE'
      ? `Another program is already using port ${PORT}, so OBS Pomodoro can't start. Close that program and open OBS Pomodoro again.`
      : `OBS Pomodoro couldn't start: ${err.message}`);
  });
}

main();
