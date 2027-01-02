/* BassMan listening coach.
   The note detector between DSP-START and DSP-END is a copy of the one in Ofirish/GigApp
   (COACH-DSP block, app cache v29). The two copies develop separately from here on.
   Changes made for BassMan are marked "BassMan:". Runs in the browser and in Node (tests). */
(function (root) {
  "use strict";
  /* DSP-START */
  const COACH_NOTE_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

  function coachFreqToPc(hz) {
    const midi = 69 + 12 * Math.log2(hz / 440);
    const r = Math.round(midi);
    return { pc: ((r % 12) + 12) % 12, midi: r, cents: Math.round((midi - r) * 100), octave: Math.floor(r / 12) - 1 };
  }

  // YIN pitch estimate (de Cheveigné & Kawahara). Returns { hz, conf } or null.
  // BassMan: how the coach listens. "strong" trusts overtones less, "sensitive" hears quieter notes.
  const tune = { dip: 0.014, dip2: 0.03, ratio: 0.4, minLevel: 0.0012 };
  function setListening(o) {
    tune.dip = o && o.lowNotes === "strong" ? 0.007 : 0.014;
    tune.dip2 = o && o.lowNotes === "strong" ? 0.01 : 0.03; // an octave is easily faked by another ringing string
    tune.ratio = o && o.lowNotes === "strong" ? 0.5 : 0.4;
    tune.minLevel = o && o.quiet === "sensitive" ? 0.0005 : 0.0012;
  }
  function coachYin(buf, start, len, sr, minHz, maxHz) {
    const tauMin = Math.max(2, Math.floor(sr / maxHz));
    const tauMax = Math.ceil(sr / minHz);
    const W = len - tauMax;
    if (W < Math.floor(sr * 0.012)) return null;
    const d = new Float32Array(tauMax + 2);
    for (let tau = 1; tau <= tauMax + 1; tau++) {
      let s = 0;
      for (let i = 0; i < W; i++) {
        const v = buf[start + i] - buf[start + i + tau];
        s += v * v;
      }
      d[tau] = s;
    }
    // cumulative mean normalised difference
    const c = new Float32Array(tauMax + 2);
    c[0] = 1;
    let run = 0;
    for (let tau = 1; tau <= tauMax + 1; tau++) {
      run += d[tau];
      c[tau] = run > 0 ? (d[tau] * tau) / run : 1;
    }
    let best = -1;
    for (let tau = tauMin; tau <= tauMax; tau++) {
      if (c[tau] < 0.2) {
        while (tau + 1 <= tauMax && c[tau + 1] < c[tau]) tau++;
        best = tau;
        break;
      }
    }
    if (best < 0) {
      let m = 1;
      for (let tau = tauMin; tau <= tauMax; tau++) {
        if (c[tau] < m) {
          m = c[tau];
          best = tau;
        }
      }
      if (best < 0 || m > 0.4) return null;
    }
    // BassMan: a small mic loses the bottom of low notes and hears mostly an overtone, so a half, third or
    // quarter of the real period can look good enough (a low E then reads E2 or B2). If a longer period
    // fits much better, that is the note.
    // true depth of a dip, which usually falls between two samples
    const depth = (t) => { const l = c[t - 1], m = c[t], r = t < tauMax ? c[t + 1] : m, q = l + r - 2 * m; return q > 0 ? Math.max(1e-4, m - (l - r) ** 2 / (8 * q)) : m; };
    const first = best;
    let low = depth(first);
    if (low > Math.min(tune.dip, tune.dip2)) {
      for (let k = 2; k <= 4 && first * k * 0.98 <= tauMax; k++) {
        const hi = Math.min(tauMax, Math.ceil(first * k * 1.02));
        let m = Math.floor(first * k * 0.98);
        for (let tau = m; tau <= hi; tau++) if (c[tau] < c[m]) m = tau;
        if (low > (k === 2 ? tune.dip2 : tune.dip) && depth(m) < low * tune.ratio) { best = m; low = depth(m); }
      }
    }
    // not sure enough here, but the octave below fits better: the caller can look for its own overtones
    let lower = false;
    if (best * 2.04 <= tauMax && low > 0.004) {
      let m = Math.floor(best * 1.96);
      for (let tau = m; tau <= Math.ceil(best * 2.04); tau++) if (c[tau] < c[m]) m = tau;
      lower = depth(m) < low * 0.6;
    }
    const a = c[best - 1];
    const b = c[best];
    const g = c[best + 1];
    const den = a - 2 * b + g;
    const shift = den !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - g)) / den)) : 0;
    const hz = sr / (best + shift);
    if (hz < minHz * 0.95 || hz > maxHz * 1.05) return null;
    return { hz, conf: Math.max(0, 1 - b), lower };
  }

  // Turns a stream of (already low-passed) samples into note onsets with a pitch.
  // feed(samples, timeOfFirstSample). Callbacks: onNote({t, hz, pc, cents, conf, level}),
  // onLevel(rms), onTuner({hz, pc, cents}).
  function makeBassListener(inRate, cb, opts) {
    // BassMan: listen longer than the guide (30 ms) before naming a note, so low E has several periods.
    const LISTEN_SEC = (opts && opts.listenSec) || 0.07;
    const DEC = inRate >= 32000 ? 4 : inRate >= 16000 ? 2 : 1;
    const sr = inRate / DEC;
    const RING = Math.ceil(sr * 2);
    const ring = new Float32Array(RING);
    const HOP = Math.max(16, Math.round(sr * 0.004));
    const MIN_HZ = 36;
    const MAX_HZ = 420;
    const NEED = Math.round(sr * LISTEN_SEC) + Math.ceil(sr / MIN_HZ);
    const SKIP = Math.round(sr * 0.018);
    const WIN = Math.round(sr * 0.025);
    const st = {
      n: 0, // samples written (decimated)
      decPhase: 0,
      t0: null, // time of decimated sample 0
      hopSum: 0,
      hopCount: 0,
      rmsHist: [],
      floor: 0.0015,
      lastOnsetN: -1e9,
      prevOnsetN: -1e9,
      pending: null,
      held: null,
      loud: 0, // how loud the player usually is
      lastTunerN: 0,
      levelN: 0,
      glideN: 0, // last check for a new pitch without a new attack (legato, slides)
      glide: null,
      okEnd: 0
    };
    const at = (i) => ring[((i % RING) + RING) % RING];
    function copyOut(from, len) {
      const out = new Float32Array(len);
      for (let i = 0; i < len; i++) out[i] = at(from + i);
      return out;
    }
    function pitchAt(from, len) {
      const seg = copyOut(from, len);
      return coachYin(seg, 0, len, sr, MIN_HZ, MAX_HZ);
    }
    // Once ~30 ms of the attack is in, find where it began: a peak-hold envelope (instant rise,
    // ~30 ms fall) climbs at a pluck while a fading tail only falls. Onset = 10% of the climb.
    function refinePending() {
      const p = st.pending;
      const from = Math.max(st.prevOnsetN + WIN, p.trig - WIN - 2 * HOP);
      const end = Math.min(st.n, p.trig + Math.round(sr * 0.03));
      const fall = Math.exp(-1 / (sr * 0.03));
      const env = [];
      let ev = 0;
      for (let i = from - Math.round(sr * 0.03); i < end; i++) {
        ev = Math.max(Math.abs(at(i)), ev * fall);
        if (i >= from) env.push(ev);
      }
      const pkFrom = Math.max(0, Math.min(env.length - 1, p.trig - WIN - from));
      let pk = pkFrom;
      for (let i = pkFrom; i < env.length; i++) if (env[i] > env[pk]) pk = i;
      let im = 0;
      for (let i = 1; i < pk; i++) if (env[i] <= env[im]) im = i;
      let climb = 0;
      for (let i = im + 1; i <= pk; i++) if (env[i] > env[i - 1]) climb += env[i] - env[i - 1];
      let acc = 0;
      let i0 = pk;
      for (let i = im + 1; i <= pk; i++) {
        if (env[i] > env[i - 1]) acc += env[i] - env[i - 1];
        if (acc >= climb * 0.1) {
          i0 = i;
          break;
        }
      }
      p.n = from + i0;
      st.lastOnsetN = p.n;
      // how far the loudness climbed once the attack was in
      const h = st.rmsHist;
      for (let i = h.length - 1; i >= 0 && h[i].n >= p.trig; i--) {
        p.rise = Math.max(p.rise, h[i].v / p.minRef);
        p.level = Math.max(p.level, h[i].v);
      }
    }
    // BassMan: one early look at a note can catch the attack or another string. Take a first reading,
    // hold the note, read again while it rings (up to 0.32 s or the next pluck), then go with the majority.
    // Is the note really f, heard an octave high? Then f's odd overtones (1, 3, 5, 7) start with this pluck.
    // If they were there before it, they belong to another string that was still ringing.
    function octaveBelow(onset, f) {
      const W = Math.round(sr * 0.09), gap = Math.round(sr * 0.012);
      const before = copyOut(onset - gap - W, W), after = copyOut(onset + SKIP, W);
      const amp = (x, hz) => {
        let re = 0, im = 0;
        for (let i = 0; i < W; i++) { const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / W), w = (2 * Math.PI * hz * i) / sr; re += x[i] * h * Math.cos(w); im += x[i] * h * Math.sin(w); }
        return Math.hypot(re, im);
      };
      const top = Math.max(amp(after, 2 * f), amp(after, 4 * f));
      return [1, 3, 5, 7].filter((k) => { const a = amp(after, k * f); return a > top * 0.025 && a > 2 * amp(before, k * f); }).length >= 2;
    }
    function readHeld(from, len) {
      const r = len > 0 ? pitchAt(from, len) : null;
      if (r && r.lower && octaveBelow(st.held.p.n, r.hz / 2)) r.maybeLow = true;
      st.held.reads.push(r ? { ...r, ...coachFreqToPc(r.hz) } : null);
      st.held.nextN = st.n + Math.round(sr * 0.05);
    }
    function finishPending(limitN) {
      const p = st.pending;
      st.pending = null;
      flushHeld();
      st.held = { p, reads: [], nextN: 0 };
      if (p.rise >= 1.4) st.lastPluckN = p.n; // for the tuner
      const from = p.n + SKIP;
      readHeld(from, Math.min(NEED, limitN - from));
    }
    function flushHeld() {
      const h = st.held;
      if (!h) return;
      st.held = null;
      const p = h.p, votes = new Map();
      h.reads.forEach((r) => {
        if (!r) return;
        const v = votes.get(r.midi) || { sum: 0, best: r, n: 0, low: 0 };
        v.sum += r.conf;
        v.n++;
        if (r.maybeLow) v.low++;
        if (r.conf >= v.best.conf) v.best = r;
        votes.set(r.midi, v);
      });
      let win = null;
      votes.forEach((v) => { if (!win || v.sum > win.sum) win = v; });
      const r = win && win.best;
      // a small bump while the same pitch keeps ringing may be a re-pluck or just the string
      // breathing; mark it weak and let the beat grid decide (it only counts near a click)
      const again = !!(r && st.lastNote && r.pc === st.lastNote.pc);
      // BassMan: the guide only did this for 0.6 s, so the slow wobble of a long low note became extra
      // notes. Small unclear knocks and faint sounds next to normal playing are weak too.
      const faint = st.loud > 0 && p.level < st.loud * (r ? 0.12 : 0.4);
      const weak = (again && p.rise < (p.level < st.loud * 0.4 ? 2 : 1.4)) || faint;
      if (r && !faint) st.lastNote = { pc: r.pc, n: p.n };
      if (!weak) { st.lastPluckN = p.n; st.loud = st.loud ? st.loud * 0.8 + p.level * 0.2 : p.level; }
      st.glide = null;
      st.okEnd = st.n;
      cb.onNote &&
        cb.onNote({ t: st.t0 + p.n / sr, hz: r ? r.hz : null, pc: r ? r.pc : null, cents: r ? r.cents : 0, midi: r ? r.midi : null, alt: r && win.low * 2 >= win.n ? r.midi - 12 : null, conf: r ? r.conf : 0, level: p.level, rise: p.rise, weak, soft: false, n: p.n });
    }
    function onHop() {
      // sliding loudness over ~25 ms (one period of low E), so a held note reads as one smooth level
      let e = 0;
      for (let i = st.n - WIN; i < st.n; i++) {
        const v = at(i);
        e += v * v;
      }
      const rms = Math.sqrt(e / WIN);
      const hist = st.rmsHist;
      // quietest level in the last 80 ms, counting only after the last note's attack
      const after = st.lastOnsetN + WIN;
      let minRecent = Infinity;
      for (let i = hist.length - 1; i >= 0; i--) {
        const h = hist[i];
        if (st.n - h.n > sr * 0.08 || h.n <= after) break;
        minRecent = Math.min(minRecent, h.v);
      }
      const prev = hist.length ? hist[hist.length - 1].v : 0;
      hist.push({ v: rms, n: st.n });
      if (hist.length > 64) hist.shift();
      // slow noise floor: follows quiet levels, ignores notes
      if (rms < st.floor) st.floor = st.floor * 0.95 + rms * 0.05;
      else if (rms < st.floor * 2.5) st.floor = st.floor * 0.995 + rms * 0.005; // BassMan: slowly up, so fading notes are not taken for noise
      st.floor = Math.max(0.0002, Math.min(st.floor, 0.05));
      // BassMan: a small mic hears a bass very quietly, so judge by how far a note stands out from the
      // noise and from the player's usual loudness, not by a fixed level
      const thresh = Math.max(tune.minLevel, st.floor * 1.7, Math.min(st.floor * 4, st.loud ? st.loud * 0.2 : Infinity));
      const gapOk = st.n - st.lastOnsetN > sr * 0.075;
      // a weak bump may not cut short a note whose pitch is still being measured
      const busy = st.held || st.pending && (st.pending.n === null || st.n - WIN - (st.pending.n + SKIP) < NEED);
      if (rms > thresh && rms > prev && isFinite(minRecent) && rms > minRecent * (busy ? 1.8 : 1.25) && gapOk) {
        if (st.pending) {
          if (st.pending.n === null) refinePending();
          finishPending(Math.max(st.pending.n + 1, st.n - WIN));
        }
        st.prevOnsetN = st.lastOnsetN;
        st.lastOnsetN = st.n - Math.round(WIN / 2);
        st.pending = { trig: st.n, n: null, level: rms, rise: rms / minRecent, minRef: minRecent };
      }
      return rms;
    }
    function feed(samples, t) {
      for (let i = 0; i < samples.length; i++) {
        if (st.decPhase === 0) {
          if (st.t0 === null) st.t0 = t + i / inRate - st.n / sr;
          const v = samples[i];
          ring[st.n % RING] = v;
          st.n++;
          st.hopSum += v * v;
          st.hopCount++;
          if (st.hopCount >= HOP) {
            st.hopSum = 0;
            st.hopCount = 0;
            const rms = onHop();
            if (cb.onLevel && st.n - st.levelN > sr * 0.08) {
              st.levelN = st.n;
              cb.onLevel(rms);
            }
          }
          if (st.pending && st.pending.n === null && st.n - st.pending.trig >= sr * 0.03) refinePending();
          if (st.pending && st.pending.n !== null && st.n - (st.pending.n + SKIP) >= NEED) finishPending(st.n);
          if (st.held && !st.pending && st.n >= st.held.nextN) {
            if (st.n - st.held.p.n > sr * 0.32) flushHeld();
            else readHeld(st.n - NEED, NEED);
          }
        }
        st.decPhase = (st.decPhase + 1) % DEC;
      }
      // keep the clock honest: re-anchor to the block time (drops / glitches)
      const expect = st.t0 + st.n / sr;
      const now = t + samples.length / inRate;
      if (Math.abs(expect - now) > 0.05) st.t0 += now - expect;
      // a new pitch with no new attack (legato on another string, hammer-on, slide):
      // two clear reads of the same new pitch in a row count as a note, without timing
      if (!st.pending && !st.held && st.lastNote && st.n - st.glideN > sr * 0.05 && st.n - st.lastOnsetN > SKIP + NEED + sr * 0.03) {
        st.glideN = st.n;
        const lvl = st.rmsHist.length ? st.rmsHist[st.rmsHist.length - 1].v : 0;
        const r = lvl > Math.max(tune.minLevel, st.floor * 4, st.loud * 0.25) ? pitchAt(st.n - NEED, NEED) : null; // BassMan: not from hum or a dying tail
        const p = r && r.conf > 0.8 ? coachFreqToPc(r.hz) : null;
        if (!p) st.glide = null;
        else if (p.pc === st.lastNote.pc) {
          st.glide = null;
          st.okEnd = st.n;
        } else if (st.glide && st.glide.pc === p.pc) {
          const n0 = Math.round((st.okEnd + st.glide.n) / 2 - NEED / 2);
          st.lastNote = { pc: p.pc, n: n0 };
          st.glide = null;
          st.okEnd = st.n;
          cb.onNote &&
            cb.onNote({ t: st.t0 + n0 / sr, hz: r.hz, pc: p.pc, cents: p.cents, midi: p.midi, conf: r.conf, level: lvl, rise: 1, weak: false, soft: true, n: n0 });
        } else st.glide = { pc: p.pc, n: st.n };
      }
      if (cb.onTuner && !st.pending && st.n - st.lastTunerN > sr * 0.12) {
        st.lastTunerN = st.n;
        const last = st.rmsHist.length ? st.rmsHist[st.rmsHist.length - 1].v : 0;
        if (last > Math.max(tune.minLevel, st.floor * 3)) {
          const r = pitchAt(st.n - NEED, NEED);
          if (r && r.conf > 0.7) {
            const p = coachFreqToPc(r.hz);
            cb.onTuner({ hz: r.hz, pc: p.pc, cents: p.cents, midi: p.midi });
          }
        }
      }
    }
    // BassMan: a short piece of what the detector heard, for finding out why a note was misread.
    function clip(from, len) {
      const first = Math.max(from, st.n - RING + 1, 0);
      return copyOut(first, Math.max(0, Math.min(len, st.n - first)));
    }
    // BassMan: a slow, precise reading for the tuner. A quarter second of sound, down to 27 Hz
    // so a very slack E string can still be read. Returns null when nothing clear is ringing.
    function readPitch() {
      const len = Math.round(sr * 0.25) + Math.ceil(sr / 27);
      if (st.n < len || st.n - (st.lastPluckN || -1e9) < len) return null; // the pluck itself reads sharp
      const lvl = st.rmsHist.length ? st.rmsHist[st.rmsHist.length - 1].v : 0;
      if (lvl < Math.max(tune.minLevel * 0.6, st.floor * 3)) return null;
      const seg = copyOut(st.n - len, len);
      const r = coachYin(seg, 0, len, sr, 27, 420);
      return r && r.conf > 0.85 ? trueFundamental(seg, r.hz) : null;
    }
    // Overtones of a thick string run sharp, and a small mic hears mostly those, so a tuned E would
    // read about 5 cents high. Measure each overtone, fit f(k) = k * f0 * sqrt(1 + B * k * k), return f0.
    function trueFundamental(seg, hz) {
      const hop = Math.round(sr * 0.08), W = seg.length - hop, pts = [];
      for (let k = 1; k <= 9 && k * hz < 480; k++) {
        const w = (2 * Math.PI * k * hz) / sr, z = [0, 0, 0, 0];
        for (let i = 0; i < W; i++) {
          const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / W), c = h * Math.cos(w * i), q = h * Math.sin(w * i);
          z[0] += seg[i] * c; z[1] -= seg[i] * q; z[2] += seg[i + hop] * c; z[3] -= seg[i + hop] * q;
        }
        let d = Math.atan2(z[3], z[2]) - Math.atan2(z[1], z[0]) - w * hop; // turn left over after one hop
        d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
        pts.push({ x: k * k, y: ((k * hz + (d * sr) / (2 * Math.PI * hop)) / k) ** 2, a: Math.hypot(z[0], z[1]) });
      }
      const top = Math.max(...pts.map((p) => p.a));
      const use = pts.filter((p) => p.a > top * 0.1);
      let sw = 0, mx = 0, my = 0, xy = 0, xx = 0;
      use.forEach((p) => { p.w = p.a * p.x; sw += p.w; mx += p.w * p.x; my += p.w * p.y; }); // higher overtones are more precise
      mx /= sw; my /= sw;
      use.forEach((p) => { xy += p.w * (p.x - mx) * (p.y - my); xx += p.w * (p.x - mx) ** 2; });
      const slope = use.length > 2 && xx > 0 ? Math.max(0, Math.min(xy / xx, my * 0.0005)) : 0;
      const f0 = Math.sqrt(Math.max(1, my - slope * mx));
      return Math.abs(1200 * Math.log2(f0 / hz)) < 25 ? f0 : hz;
    }
    return { feed, clip, readPitch, sampleRate: sr, state: st };
  }
  /* DSP-END */

  // Same filters as the guide's audio graph (Web Audio biquads, default Q), done here so that
  // tests and the tablet run exactly the same code on the raw microphone signal.
  function biquad(type, hz, sr) {
    const w = (2 * Math.PI * hz) / sr;
    const cs = Math.cos(w);
    const al = Math.sin(w) / (2 * Math.pow(10, 1 / 20));
    const a0 = 1 + al;
    const k = type === "highpass" ? (1 + cs) / 2 : (1 - cs) / 2;
    const b0 = k / a0;
    const b1 = (type === "highpass" ? -2 * k : 2 * k) / a0;
    const a1 = (-2 * cs) / a0;
    const a2 = (1 - al) / a0;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    return (x) => {
      const y = b0 * x + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x; y2 = y1; y1 = y;
      return y;
    };
  }

  // Raw microphone samples in, notes out. Clicks sit above 2 kHz, so the low-pass removes them.
  function makeCoach(rate, cb, opts) {
    const hp = biquad("highpass", 32, rate);
    const l1 = biquad("lowpass", 450, rate);
    const l2 = biquad("lowpass", 450, rate);
    const listener = makeBassListener(rate, cb, opts);
    return {
      feed(raw, t) {
        const out = new Float32Array(raw.length);
        for (let i = 0; i < raw.length; i++) out[i] = l2(l1(hp(raw[i])));
        listener.feed(out, t);
      },
      clip: listener.clip,
      readPitch: listener.readPitch,
      sampleRate: listener.sampleRate
    };
  }

  /* ---- clicks ---- */
  const CLICK = { hz: 2600, accentHz: 3200, sec: 0.012 };
  const clickEnv = (x) => Math.sin(Math.PI * x) ** 2; // x from 0 to 1

  // Finds each click in a recording. raw starts at time t0; times are when the clicks were scheduled.
  // Returns the delay of each click in ms, or null where it was not heard.
  function measureClicks(raw, rate, t0, times, spanSec) {
    const L = Math.round(CLICK.sec * rate);
    const re = new Float32Array(L);
    const im = new Float32Array(L);
    for (let i = 0; i < L; i++) {
      const e = clickEnv(i / L);
      re[i] = e * Math.cos((2 * Math.PI * CLICK.hz * i) / rate);
      im[i] = e * Math.sin((2 * Math.PI * CLICK.hz * i) / rate);
    }
    const STEP = 4;
    return times.map((time) => {
      const from = Math.round((time - t0) * rate);
      const env = [];
      for (let o = 0; o < spanSec * rate; o += STEP) {
        const p = from + o;
        if (p < 0 || p + L >= raw.length) break;
        let a = 0, b = 0;
        for (let i = 0; i < L; i++) { a += raw[p + i] * re[i]; b += raw[p + i] * im[i]; }
        env.push(Math.hypot(a, b));
      }
      if (env.length < 100) return null;
      let max = 0;
      for (const v of env) if (v > max) max = v;
      const mid = env.slice().sort((x, y) => x - y)[env.length >> 1];
      if (max < 1e-3 || max < mid * 6) return null;
      let k = env.findIndex((v) => v >= max * 0.6); // the direct sound, not a later echo
      while (k + 1 < env.length && env[k + 1] > env[k]) k++;
      return (k * STEP * 1000) / rate;
    });
  }

  /* ---- judging ---- */
  const median = (a) => {
    if (!a.length) return null;
    const s = a.slice().sort((x, y) => x - y);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };
  const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const spread = (a) => {
    if (a.length < 2) return null;
    const m = mean(a);
    return Math.sqrt(mean(a.map((v) => (v - m) ** 2)));
  };
  // how far from the click still counts as on time (same rule as the guide)
  const toleranceMs = (beatMs) => Math.max(30, Math.min(60, beatMs * 0.09));

  function noteName(midi) {
    return midi === null || midi === undefined ? "?" : COACH_NOTE_NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
  }

  function judge(expected, heard) {
    if (!heard) return "missed";
    if (heard.midi === null) return "unclear";
    // alt: the same note an octave lower, whose own overtones started with this pluck. A small mic can
    // lose the bottom of the note, so when the octave is in doubt the note that was asked for counts.
    if (heard.midi === expected || heard.alt === expected) return "right";
    return (heard.midi - expected) % 12 === 0 ? "octave" : "wrong";
  }

  // expected: [{midi, t}], heard: notes from the coach with t already corrected for the delay.
  function scoreRun(expected, heard, beatSec) {
    const tol = toleranceMs(beatSec * 1000);
    const slots = expected.map(() => []);
    const extras = [];
    heard.forEach((h) => {
      const i = Math.round((h.t - expected[0].t) / beatSec);
      if (i >= 0 && i < expected.length) slots[i].push(h);
      else if (!h.weak) extras.push(h);
    });
    const rank = { right: 0, octave: 1, wrong: 2, unclear: 3 };
    const beats = expected.map((e, i) => {
      const c = slots[i].map((h) => ({ h, v: judge(e.midi, h), d: Math.abs(h.t - e.t) * 1000 }));
      // the best reading of the beat is the played note; anything else in the beat is extra
      c.sort((a, b) => rank[a.v] - rank[b.v] || a.d - b.d);
      const m = c[0];
      c.slice(1).forEach((x) => { if (!x.h.weak) extras.push(x.h); });
      if (!m) return { expected: e.midi, heard: null, verdict: "missed", ms: null, points: 0 };
      const ms = (m.h.t - e.t) * 1000;
      const onTime = Math.abs(ms) <= tol;
      const points = m.v === "right" ? (onTime && !m.h.soft ? 1 : 0.5) : m.v === "octave" ? 0.5 : 0;
      return { expected: e.midi, heard: m.v === "right" ? e.midi : m.h.midi, verdict: m.v, ms, onTime, soft: !!m.h.soft, points, note: m.h };
    });
    const n = (f) => beats.filter(f).length;
    const devs = beats.filter((b) => (b.verdict === "right" || b.verdict === "octave") && !b.soft).map((b) => b.ms);
    const points = beats.reduce((a, b) => a + b.points, 0) - extras.length / 2;
    return {
      expected: expected.length,
      right: n((b) => b.verdict === "right"),
      onTime: n((b) => b.verdict === "right" && b.onTime),
      wrongOctave: n((b) => b.verdict === "octave"),
      softAttack: n((b) => b.soft),
      wrong: n((b) => b.verdict === "wrong" || b.verdict === "unclear"),
      missed: n((b) => b.verdict === "missed"),
      extra: extras.length,
      meanMs: mean(devs),
      spreadMs: spread(devs),
      cleanScore: Math.max(0, points / expected.length),
      beats,
      extras
    };
  }

  /* ---- tuner ---- */
  const STRINGS = [{ name: "E", midi: 28 }, { name: "A", midi: 33 }, { name: "D", midi: 38 }, { name: "G", midi: 43 }];
  const IN_TUNE = 5; // cents
  // hz: what is ringing. locked: index of the string the player picked, or null to pick the nearest.
  // Returns the string, how far off it is in cents, a short verdict and what to do about it.
  function tuneAdvice(hz, locked) {
    const off = STRINGS.map((s) => 1200 * Math.log2(hz / (440 * 2 ** ((s.midi - 69) / 12))));
    let i = locked;
    if (i === null || i === undefined) { i = 0; off.forEach((c, k) => { if (Math.abs(c) < Math.abs(off[i])) i = k; }); }
    if ((locked === null || locked === undefined) && off[3] > 250 && hz / 2 > 27) return tuneAdvice(hz / 2, null); // above every open string: an overtone
    let cents = off[i];
    if (Math.abs(cents - 1200) < 60) cents -= 1200; // the first overtone of the right string
    const s = STRINGS[i].name, a = Math.abs(cents), low = cents < 0, turn = low ? "Tighten" : "Loosen";
    const out = (state, title, hint) => ({ string: i, cents, state, title, hint });
    if (a <= IN_TUNE) return out("in", "In tune", "Leave the peg alone and let it ring a moment.");
    if (a > 180) {
      const other = off.findIndex((c, k) => k !== i && Math.abs(c) < 40);
      if (other >= 0) return out("other", `That sounds like the ${STRINGS[other].name} string`, `Pluck the open ${s} string, or tap ${STRINGS[other].name} below to tune that one.`);
    }
    const title = low ? "Too low" : "Too high";
    if (a > 80) {
      const semi = Math.max(1, Math.round(a / 100));
      return out(low ? "low" : "high", `${title} by about ${semi} semitone${semi > 1 ? "s" : ""}`, low
        ? `Tighten the ${s} peg slowly while the string rings. If it gets very stiff, stop and check it is the right peg.`
        : `Loosen the ${s} peg until the needle is left of centre, then tighten back up.`);
    }
    if (low) return out("low", title, a > 20 ? `Tighten the ${s} peg a little at a time and watch the needle climb.` : `Tighten the ${s} peg a tiny bit.`);
    return out("high", title, `${turn} the ${s} peg until it reads just low, then tighten up to the note. It holds better that way.`);
  }

  const api = { setListening, STRINGS, IN_TUNE, tuneAdvice, makeCoach, measureClicks, scoreRun, judge, noteName, median, mean, spread, toleranceMs, CLICK, clickEnv };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BassCoach = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
