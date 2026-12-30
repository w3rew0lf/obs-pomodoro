/* Ambient sound for the focus view: rain, brown noise or a lo-fi loop.
   Everything is synthesised with WebAudio, so there are no audio files to load or license.
   PomoAmbient.update({ kind, volume, playing }) fades in/out; the graph is torn down while silent. */
(function () {
  'use strict';
  const P = window.Pomo;
  const A = (window.PomoAmbient = {});
  const KINDS = ['off', 'rain', 'brown', 'lofi'];
  A.KINDS = KINDS;
  A.LABELS = { off: 'Off', rain: 'Rain', brown: 'Brown noise', lofi: 'Lo-fi' };

  let ctx = null;
  let master = null;
  let graph = null; // { kind, stop() }
  let want = { kind: 'off', volume: 0.5, playing: false };
  let teardown = null;
  const FADE = 1.2;

  const buffers = {};
  function noise(type, seconds) {
    const key = type + seconds;
    if (buffers[key]) return buffers[key];
    const n = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch += 1) {
      const d = buf.getChannelData(ch);
      let last = 0; let b0 = 0; let b1 = 0; let b2 = 0; let b3 = 0; let b4 = 0; let b5 = 0; let b6 = 0;
      for (let i = 0; i < n; i += 1) {
        const w = Math.random() * 2 - 1;
        if (type === 'brown') { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
        else if (type === 'pink') {
          b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
          b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
          d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926;
        } else if (type === 'crackle') d[i] = Math.random() < 0.0006 ? (Math.random() * 2 - 1) * 0.9 : w * 0.012;
        else d[i] = w;
      }
      // crossfade the tail into the head so the loop has no click
      const f = Math.floor(ctx.sampleRate * 0.25);
      for (let i = 0; i < f; i += 1) { const k = i / f; d[i] = d[i] * k + d[n - f + i] * (1 - k); }
    }
    buffers[key] = buf;
    return buf;
  }
  function loop(type, seconds, dest) {
    const s = ctx.createBufferSource();
    s.buffer = noise(type, seconds);
    s.loop = true;
    s.loopEnd = s.buffer.duration - 0.25;
    s.connect(dest);
    s.start();
    return s;
  }
  function filter(type, freq, q) {
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; if (q) f.Q.value = q;
    return f;
  }
  function gain(v, dest) {
    const g = ctx.createGain();
    g.gain.value = v;
    if (dest) g.connect(dest);
    return g;
  }

  /* ----------------------------------------------------------- sounds */
  function brown(out) {
    const g = gain(0.9, out);
    const lp = filter('lowpass', 900); lp.connect(g);
    const src = loop('brown', 10, lp);
    return () => src.stop();
  }

  function rain(out) {
    const bed = gain(0.55, out);
    const hp = filter('highpass', 350); const lp = filter('lowpass', 6500);
    hp.connect(lp).connect(bed);
    const s1 = loop('pink', 9, hp);
    const patter = gain(0.1, out);
    const bp = filter('bandpass', 2600, 0.6); bp.connect(patter);
    const s2 = loop('white', 7, bp);
    // slow swell, like gusts
    const lfo = ctx.createOscillator(); const depth = gain(0.12);
    lfo.frequency.value = 0.11; lfo.connect(depth).connect(bed.gain); lfo.start();
    // occasional heavier drops
    const dropBus = gain(0.35, out);
    const timer = setInterval(() => {
      const now = ctx.currentTime;
      for (let i = 0; i < 6; i += 1) {
        if (Math.random() > 0.35) continue;
        const t = now + Math.random() * 0.2;
        const src = ctx.createBufferSource(); src.buffer = noise('white', 1);
        const f = filter('bandpass', 1200 + Math.random() * 4000, 4 + Math.random() * 6);
        const g = gain(0); g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.25 + Math.random() * 0.4, t + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05 + Math.random() * 0.06);
        src.connect(f).connect(g).connect(dropBus);
        src.start(t, Math.random() * 0.5, 0.15);
      }
    }, 200);
    return () => { clearInterval(timer); s1.stop(); s2.stop(); lfo.stop(); };
  }

  function lofi(out) {
    const BPM = 74;
    const beat = 60 / BPM;
    const eighth = beat / 2;
    const swing = 0.16 * eighth;
    const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
    const CHORDS = [[53, 57, 60, 64], [52, 55, 59, 62], [50, 53, 57, 60], [48, 52, 55, 59]]; // Fmaj7 Em7 Dm7 Cmaj7

    const warm = filter('lowpass', 2400, 0.4); warm.connect(out);
    const keysBus = gain(0.16, warm);
    const drumBus = gain(0.5, warm);
    const vinyl = gain(0.55, out);
    const crack = loop('crackle', 6, vinyl);
    const hiss = filter('bandpass', 3000, 0.5); const hissG = gain(0.006, out); hiss.connect(hissG);
    const hissSrc = loop('white', 5, hiss);
    // tape wobble on the keys
    const wob = ctx.createOscillator(); wob.frequency.value = 0.4; const wobDepth = gain(6); wob.connect(wobDepth); wob.start();

    function key(midi, t, len, vel) {
      for (const [type, det] of [['sine', 0], ['triangle', 7]]) {
        const o = ctx.createOscillator(); o.type = type; o.frequency.value = mtof(midi); o.detune.value = det;
        wobDepth.connect(o.detune);
        const g = gain(0); g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(vel * (type === 'sine' ? 1 : 0.35), t + 0.02);
        g.gain.exponentialRampToValueAtTime(vel * 0.25, t + 0.9);
        g.gain.exponentialRampToValueAtTime(0.0001, t + len);
        o.connect(g).connect(keysBus); o.start(t); o.stop(t + len + 0.05);
      }
    }
    function kick(t) {
      const o = ctx.createOscillator(); const g = gain(0);
      o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.14);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.9, t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);
      o.connect(g).connect(drumBus); o.start(t); o.stop(t + 0.4);
    }
    function snare(t) {
      const s = ctx.createBufferSource(); s.buffer = noise('white', 1);
      const f = filter('bandpass', 1900, 0.8); const g = gain(0);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.32, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      s.connect(f).connect(g).connect(drumBus); s.start(t, Math.random() * 0.5, 0.25);
    }
    function hat(t, v) {
      const s = ctx.createBufferSource(); s.buffer = noise('white', 1);
      const f = filter('highpass', 7500); const g = gain(0);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(v, t + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
      s.connect(f).connect(g).connect(drumBus); s.start(t, Math.random() * 0.5, 0.06);
    }

    let step = 0; // eighth notes
    let next = ctx.currentTime + 0.1;
    function schedule() {
      while (next < ctx.currentTime + 1.5) {
        const inBar = step % 8;
        const chord = CHORDS[Math.floor(step / 8) % CHORDS.length];
        const t = next + (inBar % 2 ? swing : 0);
        if (inBar === 0) { chord.forEach((m) => key(m, t, beat * 3.6, 0.5)); key(chord[0] - 12, t, beat * 1.8, 0.7); }
        if (inBar === 5) { chord.slice(1).forEach((m) => key(m, t, beat * 1.4, 0.3)); key(chord[0] - 12, t, beat, 0.5); }
        if (inBar % 2 === 1 && Math.random() < 0.28) key(chord[Math.floor(Math.random() * 4)] + 12, t, beat * 1.2, 0.22);
        if (inBar === 0 || inBar === 4 || (inBar === 3 && Math.random() < 0.4)) kick(t);
        if (inBar === 2 || inBar === 6) snare(t);
        hat(t, inBar % 2 ? 0.05 : 0.09);
        step += 1;
        next += eighth;
      }
    }
    schedule();
    const timer = setInterval(schedule, 200);
    return () => { clearInterval(timer); crack.stop(); hissSrc.stop(); wob.stop(); };
  }

  const BUILD = { rain, brown, lofi };
  const LEVEL = { rain: 0.9, brown: 0.8, lofi: 1 };

  /* ------------------------------------------------------------ control */
  function apply() {
    const on = want.playing && want.kind !== 'off';
    if (!on && !graph) return;
    if (on) {
      ctx = P.audioCtx();
      if (!ctx) return;
      if (!master) { master = ctx.createGain(); master.gain.value = 0; master.connect(ctx.destination); }
      clearTimeout(teardown);
      if (graph && graph.kind !== want.kind) { const old = graph; graph = null; fadeTo(0, 0.3); setTimeout(() => { old.stop(); apply(); }, 350); return; }
      if (!graph) {
        const bus = gain(1, master);
        const stop = BUILD[want.kind](bus);
        graph = { kind: want.kind, stop: () => { try { stop(); } catch (_) { /* ignore */ } bus.disconnect(); } };
      }
      fadeTo(want.volume * LEVEL[want.kind], FADE);
    } else {
      fadeTo(0, FADE);
      clearTimeout(teardown);
      teardown = setTimeout(() => { if (graph && !(want.playing && want.kind !== 'off')) { graph.stop(); graph = null; } }, FADE * 1000 + 200);
    }
  }
  function fadeTo(v, secs) {
    const g = master.gain;
    const now = ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(Math.max(0, v), now + secs);
  }

  A.update = function (next) {
    const prev = want;
    want = Object.assign({}, want, next);
    if (!KINDS.includes(want.kind)) want.kind = 'off';
    if (prev.kind !== want.kind || prev.playing !== want.playing || prev.volume !== want.volume) apply();
  };
})();
