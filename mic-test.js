"use strict";
const VERSION = "0.7.0";
const C = BassCoach;
const $ = (id) => document.getElementById(id);
const KEY = "bassman-mictest";
const session = Math.random().toString(36).slice(2, 10);

/* ---- what to test ---- */
// One setup: the tablet in front of the player, clicks from its speaker.
const SETUPS = [{ id: "speaker-near", out: "speaker", place: "near", name: "Speaker, tablet close" }];
const STR = [["E", 28], ["A", 33], ["D", 38], ["G", 43]];
const pos = (midi, s) => ({ midi, string: STR[s][0], fret: midi - STR[s][1] });
const natural = (midi) => pos(midi, midi < 33 ? 0 : midi < 38 ? 1 : midi < 43 ? 2 : 3);
const where = (p) => `${p.string} string, ${p.fret ? "fret " + p.fret : "open"}`;
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const SCALE = [28, 31, 33, 35, 38, 40, 43, 45, 47, 45, 43, 40, 38, 35, 33, 31]; // E minor pentatonic, 16 notes
const WRONG = [[28, 29], [33, 34], [38, 37], [43, 45], [31, 33], [35, 34], [40, 28], [45, 47], [36, 37], [33, 45]];

const steady = (bpm) => ({
  id: "steady" + bpm, kind: "steady", bpm, name: `32 notes at ${bpm} BPM`, about: "E minor pentatonic up and down, twice, one note per click. At most 1 false extra note.",
  key: (s) => `steady${bpm}|${s.id}`, on: () => true
});
const TESTS = [
  { id: "delay", kind: "delay", name: "Device check", about: "The tablet listens to 20 of its own clicks.", key: (s) => "delay|" + s.out, on: (s) => s.place === "near" },
  { id: "notes", kind: "prompt", name: "Every note once", about: "28 notes, open E to G string fret 12. At least 27 right.", need: 27, items: range(28, 55).map((m) => ({ expect: natural(m), play: natural(m) })), key: (s) => "notes|" + s.place, on: (s) => s.out === "speaker" },
  { id: "low", kind: "prompt", name: "Lowest notes", about: "E string frets 0 to 5, four rounds. At least 22 of 24 right.", need: 22, items: range(0, 23).map((i) => ({ expect: pos(28 + (i % 6), 0), play: pos(28 + (i % 6), 0) })), key: (s) => "low|" + s.place, on: (s) => s.out === "speaker" },
  steady(40), steady(60), steady(100),
  { id: "wrong", kind: "prompt", name: "Wrong notes on purpose", about: "10 planned mistakes. At least 9 caught.", need: 9, items: WRONG.map(([e, p]) => ({ expect: natural(e), play: natural(p) })), key: (s) => "wrong|" + s.place, on: (s) => s.out === "speaker" }
];

/* ---- saved results: every attempt is kept ---- */
let store = { attempts: [], setup: SETUPS[0].id };
try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && Array.isArray(s.attempts)) store = s; } catch (e) { /* first visit, or storage is off */ }
function persist() { try { localStorage.setItem(KEY, JSON.stringify(store)); return true; } catch (e) { return false; } }
const clips = new Map(); // "attempt id:index" -> recorded piece, never stored
const setup = () => SETUPS.find((s) => s.id === store.setup) || SETUPS[0];
// Before 0.5.0 the timed tests showed the next note's place under the current note and the coach missed
// quiet notes, so those runs say nothing about the player. They stay in the results file.
const fair = (a) => a.test === "delay" || parseFloat(a.version.split(".").slice(0, 2).join(".")) >= 0.5;
const latest = (key) => store.attempts.filter((a) => a.key === key && !a.stopped && fair(a)).pop();
const outdated = (key) => store.attempts.some((a) => a.key === key && !a.stopped && !fair(a));

/* ---- microphone ---- */
let ctx = null, coach = null, stream = null, micInfo = null;
let onNote = null, record = null;
const TAP = `registerProcessor("bassman-tap", class extends AudioWorkletProcessor {
  constructor() { super(); this.b = new Float32Array(512); this.n = 0; this.t = 0; }
  process(inputs) {
    const c = inputs[0] && inputs[0][0];
    if (c) {
      if (!this.n) this.t = currentTime;
      this.b.set(c, this.n); this.n += c.length;
      if (this.n >= 512) { this.port.postMessage({ t: this.t, d: this.b.slice(0, this.n) }); this.n = 0; }
    }
    return true;
  }
});`;

async function micStart() {
  $("micMsg").textContent = "";
  if (!window.isSecureContext || !navigator.mediaDevices) { $("micMsg").textContent = "The mic only works from the page's https address. Open it in Chrome."; return; }
  $("micBtn").disabled = true;
  try {
    ctx = ctx || new AudioContext({ latencyHint: "interactive" });
    await ctx.resume();
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    if (!ctx.tapReady) {
      const url = URL.createObjectURL(new Blob([TAP], { type: "text/javascript" }));
      await ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      ctx.tapReady = true;
    }
    const src = ctx.createMediaStreamSource(stream);
    const tap = new AudioWorkletNode(ctx, "bassman-tap", { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: "explicit" });
    const mute = ctx.createGain();
    mute.gain.value = 0;
    src.connect(tap); tap.connect(mute); mute.connect(ctx.destination);
    coach = C.makeCoach(ctx.sampleRate, { onNote: (n) => onNote && onNote(n), onLevel: showLevel, onTuner: showTuner });
    tap.port.onmessage = (e) => { if (record) record.push(e.data); coach.feed(e.data.d, e.data.t); };
    const track = stream.getAudioTracks()[0];
    micInfo = { label: track.label, settings: track.getSettings ? track.getSettings() : null };
    delete (micInfo.settings || {}).deviceId; delete (micInfo.settings || {}).groupId;
    track.onended = () => { coach = null; if (run) stopRun("The mic was disconnected."); tunerClose(); showMic(false); $("micMsg").textContent = "The mic was disconnected. Turn it on again."; };
    showMic(true);
    if (micInfo.settings && (micInfo.settings.echoCancellation || micInfo.settings.noiseSuppression || micInfo.settings.autoGainControl))
      $("micMsg").textContent = "This device keeps its own sound processing on, which can blur bass notes. The results file records it.";
  } catch (e) {
    $("micMsg").textContent = e.name === "NotAllowedError" ? "The mic is blocked. Allow it in Chrome's site settings for this page, then try again." : e.name === "NotFoundError" ? "No microphone was found." : "The mic could not start: " + e.message;
  }
  $("micBtn").disabled = false;
  drawHome();
}
function showMic(on) { $("micOff").hidden = on; $("micOn").hidden = !on; drawHome(); }
function showLevel(rms) {
  const db = 20 * Math.log10(Math.max(1e-5, rms));
  $("lvl").style.width = Math.max(0, Math.min(100, ((db + 60) / 54) * 100)) + "%";
  $("lvl").classList.toggle("hot", db > -8);
}
function showTuner(p) {
  if (run) return;
  $("tName").textContent = C.noteName(p.midi);
  $("tCents").textContent = Math.abs(p.cents) <= 8 ? "In tune" : `${Math.abs(p.cents)} cents too ${p.cents > 0 ? "high" : "low"}`;
}

/* ---- clicks ---- */
let clickGain = null;
function scheduleClicks(times, accentEvery) {
  clickGain = ctx.createGain();
  clickGain.gain.value = 0.7;
  clickGain.connect(ctx.destination);
  const n = Math.round(C.CLICK.sec * ctx.sampleRate);
  const make = (hz) => {
    const b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = C.clickEnv(i / n) * Math.sin((2 * Math.PI * hz * i) / ctx.sampleRate);
    return b;
  };
  const plain = make(C.CLICK.hz), accent = make(C.CLICK.accentHz);
  times.forEach((t, i) => { const s = ctx.createBufferSource(); s.buffer = accentEvery && i % accentEvery === 0 ? accent : plain; s.connect(clickGain); s.start(t); });
}
function killClicks() { if (clickGain) clickGain.disconnect(); clickGain = null; }

/* ---- the neck in a test: where to play now, and what comes next ---- */
let shownNeck = null;
function showSpot(now, next, frets) {
  const lo = frets ? frets[0] : now.fret <= 5 ? 0 : now.fret === 6 ? 5 : 7;
  if (!shownNeck || shownNeck.lo !== lo) shownNeck = { lo, cells: drawNeck({ frets: range(lo, lo + 5) }, null, $("rGrid")) };
  shownNeck.cells.forEach((b) => { b.classList.remove("now", "next"); b.textContent = ""; });
  const at = (p) => shownNeck.cells.get(STR.findIndex((s) => s[0] === p.string) + ":" + p.fret);
  if (next && at(next)) { at(next).classList.add("next"); at(next).textContent = C.noteName(next.midi).replace(/\d+$/, ""); }
  if (at(now)) { at(now).classList.remove("next"); at(now).classList.add("now"); at(now).textContent = C.noteName(now.midi).replace(/\d+$/, ""); }
}

/* ---- running a test ---- */
let run = null, lock = null, practising = false;
class Stopped extends Error {}
const sleep = (ms) => new Promise((res, rej) => { const r = run, id = setTimeout(res, ms); r.cancel.push(() => { clearTimeout(id); rej(new Stopped()); }); });
async function keepAwake() { try { if ((run || tuner || practising) && navigator.wakeLock) lock = await navigator.wakeLock.request("screen"); } catch (e) { /* not available */ } }
function stopRun(why) { if (!run || run.over) return; run.over = true; run.why = why || ""; run.cancel.splice(0).forEach((f) => f()); }

// The parts of a finished test that went wrong: single notes, or groups of 4 beats in a timed test.
function failedParts(test, a) {
  if (!a || !a.items || a.stopped || test.kind === "delay") return [];
  let list;
  if (test.kind === "prompt") list = range(0, a.items.length - 1).filter((i) => !a.items[i].ok);
  else {
    const bars = new Set();
    a.items.forEach((x, i) => { if (x.verdict !== "right") bars.add(i >> 2); });
    a.extras.forEach((x) => bars.add(Math.max(0, Math.min(31, Math.round(x.atBeat))) >> 2));
    list = range(0, 31).filter((i) => bars.has(i >> 2));
  }
  return list.length < a.items.length ? list : []; // everything failed: that is just running it again
}
function repeatButton(test, a) {
  const f = failedParts(test, a);
  if (!f.length) return null;
  const b = document.createElement("button");
  b.textContent = test.kind === "prompt" ? `Repeat ${f.length} missed note${f.length > 1 ? "s" : ""}` : `Repeat missed parts (${f.length} notes)`;
  b.dataset.repeat = test.id; b.disabled = !coach;
  b.onclick = () => start(test, a);
  return b;
}
async function start(test, base) {
  if (run) return;
  if (!coach) { $("micMsg").textContent = "Turn the mic on first."; $("micBtn").focus(); $("micBtn").scrollIntoView({ block: "center" }); return; }
  const s = setup();
  run = { test, cancel: [], over: false, why: "" };
  const a = { id: `${Date.now().toString(36)}-${session}`, test: test.id, key: test.key(s), setup: s.id, at: new Date().toISOString(), session, version: VERSION };
  const parts = base ? failedParts(test, base) : null;
  if (parts) { a.repeatOf = base.id; a.repeated = parts; a.round = (base.round || 1) + 1; }
  $("page").inert = true; $("res").hidden = true; $("run").hidden = false;
  $("run").classList.toggle("steady", test.kind === "steady");
  $("rTitle").textContent = test.name;
  $("rBtns").hidden = test.kind !== "prompt"; $("rGrid").hidden = test.kind === "delay"; $("rGrid").innerHTML = ""; shownNeck = null; delete $("rGrid").dataset.start; $("rBig").textContent = "";
  $("rBar").style.width = "0"; $("rSay").textContent = ""; $("rSay").className = "say"; $("rWhere").textContent = "";
  $("rStop").focus();
  keepAwake();
  try {
    await ctx.resume();
    await { delay: runDelay, prompt: runPrompt, steady: runSteady }[test.kind](test, s, a, base, parts);
  } catch (e) {
    a.stopped = true;
    if (!(e instanceof Stopped)) { a.error = String(e && e.message); run.why = "Something went wrong: " + a.error; }
  }
  onNote = null; record = null; killClicks();
  if (lock) { lock.release().catch(() => {}); lock = null; }
  const why = run.why;
  run = null;
  if (!a.stopped || a.items) store.attempts.push(a);
  const saved = persist();
  $("run").hidden = true;
  if (a.stopped) { $("page").inert = false; $("expMsg").textContent = why; drawHome(); if (why) alertLine(why); return; }
  showResult(test, a);
  if (!saved) $("sNote").textContent += " This browser could not store the result, so save the results file before closing the page.";
}
function alertLine(text) { $("micMsg").textContent = text; $("micMsg").scrollIntoView({ block: "center" }); }

async function runDelay(test, s, a) {
  $("rBig").textContent = "Shh"; $("rWhere").textContent = "Media volume up, keep quiet for 15 seconds";
  await sleep(1500);
  const N = 20, GAP = 0.6, t0 = ctx.currentTime + 0.5, times = range(0, N - 1).map((i) => t0 + i * GAP);
  record = [];
  scheduleClicks(times);
  for (let i = 0; i < N; i++) { await sleep(Math.max(0, (times[i] - ctx.currentTime) * 1000)); $("rSay").textContent = `Click ${i + 1} of ${N}`; $("rBar").style.width = ((i + 1) / N) * 100 + "%"; }
  await sleep(900);
  const got = record; record = null;
  if (!got.length) throw new Error("no sound arrived from the mic");
  const r0 = got[0].t, last = got[got.length - 1], raw = new Float32Array(Math.ceil((last.t - r0) * ctx.sampleRate) + last.d.length + 8);
  got.forEach((c) => raw.set(c.d, Math.max(0, Math.round((c.t - r0) * ctx.sampleRate)))); // placed by time, so a dropout can't shift the rest
  a.delaysMs = C.measureClicks(raw, ctx.sampleRate, r0, times, 0.45);
  const ok = a.delaysMs.filter((d) => d !== null);
  a.heard = ok.length; a.of = N;
  a.typicalMs = C.median(ok);
  a.worstMs = ok.length ? Math.max(...ok.map((d) => Math.abs(d - a.typicalMs))) : null;
  a.rangeMs = ok.length ? Math.max(...ok) - Math.min(...ok) : null;
  a.reported = { baseMs: (ctx.baseLatency || 0) * 1000, outputMs: (ctx.outputLatency || 0) * 1000 };
  a.pass = ok.length === N && a.worstMs <= 5;
}

async function runPrompt(test, s, a, base, parts) {
  const order = parts || range(0, test.items.length - 1);
  a.items = base ? base.items.slice() : []; a.retakes = 0; a.ignored = 0;
  const wrongTest = test.id === "wrong", loud = [];
  // how loud this player usually is, from earlier runs, so the very first note can be told from a faint hum
  const usual = C.median(store.attempts.slice(-12).flatMap((x) => x.items || []).filter((x) => x && x.verdict === "right" && x.level).map((x) => x.level)) || 0;
  let last = null, silent = 0, tries = 0;
  a.unclearTries = 0;
  for (let p = 0; p < order.length; ) {
    const i = order[p], it = test.items[i];
    $("rBar").style.width = (p / order.length) * 100 + "%";
    $("rBig").textContent = C.noteName(it.play.midi); $("rBig").dataset.play = it.play.midi; $("rBig").dataset.step = `${p}-${a.retakes}`;
    $("rWhere").textContent = where(it.play);
    showSpot(it.play, null);
    $("rSay").className = "say soft"; $("rSay").textContent = wrongTest ? `The coach expects ${C.noteName(it.expect.midi)}. Play this wrong note instead.` : `Note ${p + 1} of ${order.length}. Play it once and let it ring.`;
    $("rRedo").disabled = p === 0;
    const armed = ctx.currentTime + (p === 0 ? 0.8 : 0.1); // not the tap on the button
    if (tries) { $("rSay").className = "say no"; $("rSay").textContent = "Two strings at once, or a muffled note. Mute the others and play it again."; }
    const got = await new Promise((res, rej) => {
      const timer = setTimeout(() => res({ silent: true }), 15000);
      const done = (v) => { clearTimeout(timer); onNote = null; res(v); };
      run.cancel.push(() => { clearTimeout(timer); rej(new Stopped()); });
      $("rSkip").onclick = () => done({ skipped: true });
      $("rRedo").onclick = () => done({ redo: true });
      onNote = (n) => {
        if (n.t < armed) return;
        const typical = loud.length > 2 ? C.median(loud) : usual || C.median(loud) || 0;
        // the previous note still ringing, or a small knock, is not an answer
        const tail = last && n.midi === last.midi && n.rise < 2 && it.expect.midi !== last.midi;
        if (n.weak || n.soft || tail || n.level < typical * 0.12 || (n.midi === null && n.level < typical * 0.35)) { a.ignored++; return; }
        done({ note: n });
      };
    });
    if (got.redo) { p--; if (!base) a.items.pop(); clips.delete(`${a.id}:${order[p]}`); a.retakes++; last = null; continue; }
    // no clear pitch usually means another string was still ringing: ask again, at most twice
    if (got.note && got.note.midi === null && tries < 2) { tries++; a.unclearTries++; continue; }
    tries = 0;
    const n = got.note || null, verdict = C.judge(it.expect.midi, n);
    const right = wrongTest ? !!n && verdict !== "right" : verdict === "right";
    a.items[i] = { expected: it.expect.midi, played: it.play.midi, heard: n ? (verdict === "right" ? it.expect.midi : n.midi) : null, octaveGuess: n && n.alt === it.expect.midi && n.midi !== n.alt, verdict, ok: right, skipped: !!got.skipped, hz: n && n.hz ? +n.hz.toFixed(2) : null, cents: n ? n.cents : null, conf: n ? +n.conf.toFixed(3) : null, level: n ? +n.level.toFixed(4) : null };
    const idx = i;
    if (n) {
      last = n; loud.push(n.level); silent = 0;
      if (n.midi !== it.play.midi) { const c = coach; setTimeout(() => clips.set(`${a.id}:${idx}`, c.clip(n.n - Math.round(c.sampleRate * 0.05), Math.round(c.sampleRate * 0.6))), 520); }
    } else silent++;
    $("rSay").className = "say " + (right ? "ok" : "no");
    $("rSay").textContent = !n ? "Nothing heard" : wrongTest ? (right ? `Caught: heard ${C.noteName(n.midi)}` : "Not caught") : right ? "Right" : `Heard ${n.midi === null ? "a sound with no clear note" : C.noteName(n.midi)}`;
    if (silent >= 3 && !got.skipped) { stopRun("Three notes in a row were not heard, so the test stopped. Turn the bass up or move the tablet closer."); throw new Stopped(); }
    await sleep(1000);
    p++;
  }
  a.of = test.items.length; a.good = a.items.filter((x) => x.ok).length;
  a.pass = a.good >= test.need;
}

async function runSteady(test, s, a, base, parts) {
  const idx = parts || range(0, 31), beat = 60 / test.bpm, N = idx.length, IN = 4;
  const seq = idx.map((i) => SCALE[i % 16]);
  const spots = seq.map(natural), FR = range(0, 5);
  showSpot(spots[0], spots[1], FR);
  $("rBig").textContent = C.noteName(seq[0]); $("rGrid").dataset.seq = seq.join(","); $("rWhere").innerHTML = `<b>${where(spots[0])}</b><span class="nx">first note, after 4 clicks</span>`;
  await sleep(3500);
  const d = latest("delay|" + s.out);
  const delay = d && d.typicalMs !== null ? d.typicalMs / 1000 : null;
  const t0 = ctx.currentTime + 0.3 + IN * beat, notes = [], cut = new Map();
  scheduleClicks(range(-IN, N - 1).map((i) => t0 + i * beat), 4);
  $("rGrid").dataset.start = t0; $("rGrid").dataset.beat = beat;
  onNote = (n) => {
    notes.push(n);
    const c = coach;
    setTimeout(() => cut.set(n, c.clip(n.n - Math.round(c.sampleRate * 0.05), Math.round(c.sampleRate * 0.6))), 520);
    if (!n.weak) $("rSay").textContent = "Heard " + (n.midi === null ? "an unclear sound" : C.noteName(n.midi));
  };
  $("rSay").className = "say soft"; $("rSay").textContent = "";
  const lag = ctx.outputLatency || (delay || 0.08) / 2;
  for (let shown = -99, end = t0 + N * beat; ctx.currentTime < end + lag; ) {
    const i = Math.floor((ctx.currentTime - lag - t0) / beat);
    if (i !== shown && i < N) {
      shown = i;
      if (i < 0) { $("rBig").textContent = Math.max(1, i + IN + 1); $("rWhere").innerHTML = `<b>Count-in</b><span class="nx">first note ${C.noteName(seq[0])}, ${where(spots[0])}</span>`; }
      else { $("rBig").textContent = C.noteName(seq[i]); showSpot(spots[i], spots[i + 1], FR); $("rWhere").innerHTML = `<b>${where(spots[i])}</b><span class="nx">${i + 1 < N ? `then ${C.noteName(seq[i + 1])}, ${where(spots[i + 1])}` : "last note"}</span>`; $("rBar").style.width = ((i + 1) / N) * 100 + "%"; }
    }
    await sleep(12);
  }
  await sleep(900);
  onNote = null;
  let used = delay;
  if (used === null) { // no device check yet: take the player's own average as the delay
    const off = notes.filter((n) => !n.weak).map((n) => { const x = (n.t - t0) / beat; return (x - Math.floor(x + 0.25)) * beat; });
    used = C.median(off) || 0;
  }
  const r = C.scoreRun(seq.map((midi, i) => ({ midi, t: t0 + i * beat })), notes.map((n) => ({ ...n, src: n, t: n.t - used })), beat);
  const round = (v, p) => (v === null || v === undefined ? null : +v.toFixed(p));
  Object.assign(a, { bpm: test.bpm, delayMs: round(used * 1000, 1), delayMeasured: delay !== null, delayFromThisVisit: !!d && d.session === session });
  const fresh = r.beats.map((b) => ({ expected: b.expected, heard: b.heard, verdict: b.verdict, ms: round(b.ms, 0), soft: !!b.soft, cents: b.note && b.note.midi !== null ? b.note.cents : null, conf: b.note ? round(b.note.conf, 2) : null, level: b.note ? round(b.note.level, 4) : null }));
  // put the repeated beats back in their place; everything else stays as it was in the earlier run
  a.items = base ? base.items.slice() : [];
  fresh.forEach((x, k) => (a.items[idx[k]] = x));
  const home = (b) => { const k = Math.max(0, Math.min(N - 1, Math.round(b))); return idx[k] + (b - k); };
  const kept = base ? base.extras.filter((x) => !idx.includes(Math.max(0, Math.min(31, Math.round(x.atBeat))))) : [];
  a.extras = r.extras.map((n) => ({ heard: n.midi, atBeat: round(home((n.t - t0) / beat), 2), level: round(n.level, 4), rise: round(n.rise, 2), soft: n.soft })).concat(kept);
  recount(a);
  a.weakBumps = notes.filter((n) => n.weak).length;
  r.beats.forEach((b, i) => { if (b.note && b.verdict !== "right" && cut.get(b.note.src)) clips.set(`${a.id}:${idx[i]}`, cut.get(b.note.src)); });
  r.extras.forEach((n, i) => { if (cut.get(n.src)) clips.set(`${a.id}:extra${i}`, cut.get(n.src)); });
  a.heardNotes = 32 - a.missed;
  a.pass = a.heardNotes < 24 ? null : a.extra <= 1;
}
function recount(a) {
  const tol = C.toleranceMs(60000 / a.bpm), n = (f) => a.items.filter(f).length, round = (v, p) => (v === null ? null : +v.toFixed(p));
  const onTime = (x) => Math.abs(x.ms) <= tol;
  a.expected = a.items.length;
  a.right = n((x) => x.verdict === "right"); a.onTime = n((x) => x.verdict === "right" && onTime(x));
  a.wrongOctave = n((x) => x.verdict === "octave"); a.softAttack = n((x) => x.soft);
  a.wrong = n((x) => x.verdict === "wrong" || x.verdict === "unclear"); a.missed = n((x) => x.verdict === "missed"); a.extra = a.extras.length;
  const devs = a.items.filter((x) => (x.verdict === "right" || x.verdict === "octave") && !x.soft).map((x) => x.ms);
  a.meanMs = round(C.mean(devs), 1); a.spreadMs = round(C.spread(devs), 1);
  const pts = a.items.reduce((t, x) => t + (x.verdict === "right" ? (onTime(x) && !x.soft ? 1 : 0.5) : x.verdict === "octave" ? 0.5 : 0), 0);
  a.cleanScore = round(Math.max(0, (pts - a.extra / 2) / a.expected), 3);
}

/* ---- results ---- */
function line(test, a) { return summary(test, a) + (a.round > 1 ? ", after repeating missed parts" : ""); }
function summary(test, a) {
  if (test.kind === "delay") return a.heard < a.of ? `${a.heard} of ${a.of} clicks heard` : `Delay ${a.typicalMs.toFixed(0)} ms, off by ${a.worstMs.toFixed(1)} ms at most`;
  if (test.kind === "prompt") return `${a.good} of ${a.of} ${test.id === "wrong" ? "caught" : "right"}`;
  if (a.pass === null) return `Only ${a.heardNotes} of 32 notes heard`;
  return `${a.extra} extra, ${a.right} of 32 right, clean score ${Math.round(a.cleanScore * 100)}%`;
}
// Says so when the misses have one simple cause
function likelyCause(a) {
  const heard = (a.items || []).filter((x) => x.heard !== null && x.heard !== undefined);
  if (heard.length < 6) return "";
  const cents = C.median(heard.filter((x) => typeof x.cents === "number").map((x) => x.cents)) || 0;
  if (Math.abs(cents) >= 20) return ` The bass reads about ${Math.abs(Math.round(cents))} cents ${cents < 0 ? "low" : "high"}. Tune it first.`;
  if (a.test.startsWith("steady")) {
    const hits = (k) => a.items.filter((x, i) => a.items[i + k] && x.heard === a.items[i + k].expected).length;
    for (const k of [1, -1]) if (hits(k) >= 12 && hits(k) > hits(0) * 1.5) return ` You were one note ${k > 0 ? "ahead of" : "behind"} the click.`;
  }
  const octave = heard.filter((x) => x.verdict === "octave").length;
  if (octave >= 3) return ` ${octave} notes were heard in the wrong octave.`;
  return "";
}
function showResult(test, a) {
  $("res").hidden = false;
  $("sStamp").textContent = a.pass ? "Pass" : a.pass === null ? "Can't tell" : "Not yet";
  $("sStamp").className = "stamp " + (a.pass ? "ok" : "no");
  $("sLine").textContent = line(test, a);
  let note = "", chips = [];
  if (test.kind === "delay") note = a.pass ? "Click timing on this output can be trusted." : a.heard < a.of ? "Turn the media volume up, then run again." : "The delay jumps around. Close other apps and run it again.";
  else if (test.kind === "prompt") {
    chips = a.items.filter((x) => !x.ok).map((x) => [test.id === "wrong" ? `Played ${C.noteName(x.played)}, accepted as ${C.noteName(x.expected)}` : `${C.noteName(x.expected)}: ${x.skipped ? "skipped" : x.verdict === "missed" ? "not heard" : "heard " + (x.heard === null ? "no clear note" : C.noteName(x.heard))}`, 1]);
    note = a.pass && !chips.length ? "Nothing was misread." : "What was misread:";
  } else {
    note = a.pass === null ? "Too few notes to judge. Turn up, or run it again." : `Timing: ${a.meanMs === null ? "unknown" : `${Math.abs(a.meanMs).toFixed(0)} ms ${a.meanMs < 0 ? "early" : "late"} on average, spread ${(a.spreadMs || 0).toFixed(0)} ms`}.${a.delayMeasured ? "" : " Run the device check first for fair timing."}${a.extra ? " If you really played the extra notes, run it again." : ""}`;
    chips = a.items.map((x) => [x.verdict === "right" ? C.noteName(x.expected) : `${C.noteName(x.expected)}: ${x.verdict === "missed" ? "not heard" : "heard " + (x.heard === null ? "?" : C.noteName(x.heard))}`, x.verdict !== "right"]).concat(a.extras.map((x) => [`Extra ${x.heard === null ? "sound" : C.noteName(x.heard)} at beat ${(x.atBeat + 1).toFixed(1)}`, 1]));
  }
  $("sNote").textContent = a.pass ? note : note.replace("What was misread:", "") + likelyCause(a) + (note === "What was misread:" ? " What was misread:" : "");
  $("sChips").innerHTML = "";
  chips.forEach(([t, bad]) => { const e = document.createElement("span"); e.textContent = t; if (bad) e.className = "bad"; $("sChips").append(e); });
  const list = TESTS.filter((t) => t.on(setup())), next = list.find((t) => !latest(t.key(setup())));
  $("sNext").hidden = !next;
  if (next) { $("sNext").textContent = "Next: " + next.name; $("sNext").onclick = () => start(next); }
  $("sAgain").onclick = () => start(test);
  const rep = repeatButton(test, a);
  $("sRepeat").replaceChildren(...(rep ? [rep] : []));
  if (rep && !a.pass) rep.className = "go";
  $("sNext").className = rep && !a.pass ? "" : "go";
  $("sAsk").onclick = () => askOpen(test, a);
  (rep && !a.pass ? rep : next ? $("sNext") : $("sDone")).focus();
  drawHome();
}
$("sDone").onclick = () => { $("res").hidden = true; $("page").inert = false; drawHome(); };
$("rStop").onclick = () => stopRun("");

function drawHome() {
  const s = setup();
  $("tests").innerHTML = "";
  TESTS.filter((t) => t.on(s)).forEach((t) => {
    const a = latest(t.key(s)), li = document.createElement("li");
    li.innerHTML = `<div><b>${t.name}</b><br><span class="soft">${t.about}</span></div><div class="st"></div>`;
    const st = li.querySelector(".st");
    st.textContent = a ? `${a.pass ? "Pass" : a.pass === null ? "Can't tell" : "Not yet"}: ${line(t, a)}` : outdated(t.key(s)) ? "Please run this again. The old run was unfair." : "";
    st.className = "st " + (a ? (a.pass ? "ok" : "no") : "");
    const b = document.createElement("button");
    b.textContent = a ? "Again" : "Start"; b.dataset.test = t.id; b.disabled = !coach;
    b.setAttribute("aria-label", `${b.textContent}: ${t.name}`);
    if (!a && coach) b.className = "go";
    b.onclick = () => start(t);
    const box = document.createElement("div"); box.className = "tb"; box.append(b);
    const rep = repeatButton(t, a);
    if (rep) { if (!a.pass) rep.className = "go"; box.append(rep); }
    li.append(box); $("tests").append(li);
  });
  $("save").disabled = !store.attempts.length; $("share").disabled = !store.attempts.length;
}

/* ---- tuner ---- */
let tuner = null;
{ // the dial: 50 cents either side, 60 degrees each way
  const at = (c, r) => { const g = (c * 1.2 * Math.PI) / 180; return `${(300 + r * Math.sin(g)).toFixed(1)} ${(300 - r * Math.cos(g)).toFixed(1)}`; };
  let h = `<path class="arc" d="M${at(-50, 262)} A262 262 0 0 1 ${at(50, 262)}"/><path class="zone" d="M${at(-C.IN_TUNE, 262)} A262 262 0 0 1 ${at(C.IN_TUNE, 262)}"/>`;
  for (let c = -50; c <= 50; c += 10) h += `<path class="tk" d="M${at(c, c % 50 ? 250 : 240)} L${at(c, 274)}"/>`;
  $("ticks").innerHTML = h + '<text x="62" y="222">Low</text><text x="538" y="222">High</text>';
}
async function tunerOpen() {
  if (run || tuner) return;
  if (!coach) await micStart();
  if (!coach) return;
  tuner = { locked: null, done: new Set(), hits: [], good: 0, quiet: 0, timer: 0 };
  $("page").inert = true; $("tune").hidden = false;
  tunerIdle(); drawPegs(null);
  tuner.timer = setInterval(tunerTick, 80);
  keepAwake(); $("uClose").focus();
}
function tunerClose() {
  if (!tuner) return;
  clearInterval(tuner.timer); tuner = null;
  if (lock) { lock.release().catch(() => {}); lock = null; }
  $("tune").hidden = true; $("page").inert = false; $("tuneBtn").focus();
}
function tunerIdle() {
  const all = tuner.done.size === 4, s = tuner.locked === null ? "" : C.STRINGS[tuner.locked].name;
  $("tune").classList.remove("in"); $("needle").classList.remove("live"); $("needle").style.transform = "rotate(0deg)";
  $("uName").textContent = s; $("uCents").textContent = "";
  $("uTitle").textContent = all ? "All four strings are in tune" : `Pluck ${s ? "the open " + s : "an open"} string`;
  $("uHint").textContent = all ? "Check E once more. Tightening the other strings can pull it down a little." : s === "E" ? "Pluck it softly near the neck and mute the others. If it isn't heard, touch it over fret 12 and play the harmonic." : "Play it on its own, let it ring, and rest your hand on the other strings.";
}
function drawPegs(active) {
  C.STRINGS.forEach((s, i) => {
    let b = $("pegs").children[i];
    if (!b) { b = document.createElement("button"); b.innerHTML = `${s.name}<small></small>`; b.onclick = () => { tuner.locked = i; tuner.hits = []; tuner.good = 0; tunerIdle(); drawPegs(i); }; $("pegs").append(b); }
    const ok = tuner.done.has(i);
    b.className = ok ? "done" : ""; b.setAttribute("aria-pressed", i === active);
    b.lastChild.textContent = ok ? "In tune ✓" : ["4th, thick", "3rd", "2nd", "1st, thin"][i];
  });
  $("uAuto").setAttribute("aria-pressed", tuner.locked === null); $("uAuto").disabled = tuner.locked === null;
}
function tunerTick() {
  const u = tuner, hz = coach && coach.readPitch();
  if (!hz) { u.good = 0; if (++u.quiet === 5) u.hits = []; if (u.quiet === 5) $("needle").classList.remove("live"); if (u.quiet === 45) { tunerIdle(); drawPegs(u.locked); } return; }
  u.quiet = 0;
  if (u.hits.length && Math.abs(1200 * Math.log2(hz / C.median(u.hits))) > 70) u.jump = (u.jump || 0) + 1; else u.jump = 0;
  if (u.jump && u.jump < 3) return; // one odd reading must not throw the needle
  if (u.jump) { u.hits = []; u.jump = 0; u.good = 0; }
  u.hits.push(hz); if (u.hits.length > 5) u.hits.shift();
  if (u.hits.length < 3) return;
  const r = C.tuneAdvice(C.median(u.hits), u.locked), c = Math.round(r.cents);
  $("uName").textContent = C.STRINGS[r.string].name;
  $("uCents").textContent = r.state === "in" && !c ? "0 cents" : `${c > 0 ? "+" : "−"}${Math.abs(c)} cents`;
  $("needle").classList.add("live"); $("needle").style.transform = `rotate(${Math.max(-54, Math.min(54, r.cents)) * 1.2}deg)`;
  $("tune").classList.toggle("in", r.state === "in");
  $("uTitle").textContent = r.title;
  if (r.state === "in") { if (++u.good === 9) u.done.add(r.string); } else { u.good = 0; if (r.state !== "other" && Math.abs(r.cents) > 8) u.done.delete(r.string); }
  const next = C.STRINGS.findIndex((s, i) => !u.done.has(i));
  const hint = r.state === "in" && u.good >= 9 ? (next < 0 ? "All four strings are done. Check E once more, it can drop a little." : `Done. Next, pluck the open ${C.STRINGS[next].name} string.`) : r.hint;
  if ($("uHint").textContent !== hint) $("uHint").textContent = hint;
  if (r.state === "in" && u.good >= 9 && u.locked !== null && next >= 0) u.locked = null; // move on by itself
  drawPegs(r.string);
}
$("tuneBtn").onclick = tunerOpen; $("uClose").onclick = tunerClose;
$("uAuto").onclick = () => { tuner.locked = null; tuner.hits = []; tunerIdle(); drawPegs(null); };
addEventListener("keydown", (e) => { if (e.key === "Escape") tunerClose(); });

/* ---- export ---- */
let device = { userAgent: navigator.userAgent, screen: `${screen.width}x${screen.height}`, dpr: devicePixelRatio };
if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues)
  navigator.userAgentData.getHighEntropyValues(["model", "platformVersion", "fullVersionList"]).then((v) => {
    device = { ...device, model: v.model, platform: v.platform, platformVersion: v.platformVersion, browser: v.fullVersionList };
    if (v.model) $("dev").textContent = `This device reports itself as ${v.model}. The results file includes that.`;
  }).catch(() => {});
function b64(f) {
  const p = new Int16Array(f.length);
  let peak = 1e-6; for (const v of f) peak = Math.max(peak, Math.abs(v));
  for (let i = 0; i < f.length; i++) p[i] = Math.round((f[i] / peak) * 32000);
  const u = new Uint8Array(p.buffer); let s = "";
  for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
  return { peak: +peak.toFixed(5), pcm16: btoa(s) };
}
function results() {
  const out = {
    app: "bassman-mictest", version: VERSION, exportedAt: new Date().toISOString(), device,
    audio: ctx ? { sampleRate: ctx.sampleRate, baseLatency: ctx.baseLatency, outputLatency: ctx.outputLatency, mic: micInfo } : null,
    listening: prefs.listening, feedback: store.feedback || [], attempts: store.attempts
  };
  if ($("clips").checked) out.clips = { rate: coach ? coach.sampleRate : ctx ? ctx.sampleRate / 4 : null, list: [...clips].slice(-80).map(([id, f]) => ({ id, ...b64(f) })) };
  return JSON.stringify(out);
}
function fileName(ext) { const d = new Date(), p = (n) => String(n).padStart(2, "0"); return `bassman-mictest-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.${ext}`; }
$("save").onclick = () => {
  const url = URL.createObjectURL(new Blob([results()], { type: "application/json" })), a = document.createElement("a");
  a.href = url; a.download = fileName("json"); a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  $("expMsg").textContent = `Saved ${a.download} to Downloads. Attach it in the BassMan chat.`;
};
// Chrome only shares some file types, and plain text is one of them
const shareFile = () => new File([results()], fileName("txt"), { type: "text/plain" });
try { $("share").hidden = !(navigator.canShare && navigator.canShare({ files: [new File(["x"], "x.txt", { type: "text/plain" })] })); } catch (e) { /* keep hidden */ }
$("share").onclick = async () => { try { await navigator.share({ files: [shareFile()], title: "BassMan mic test" }); } catch (e) { if (e.name !== "AbortError") $("expMsg").textContent = "Sharing did not work here. Use Save results file."; } };

/* ---- install and offline ---- */
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
  navigator.serviceWorker.ready.then((r) => r.active && r.active.postMessage("refill"));
}
let installAsk = null;
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installAsk = e; $("install").hidden = false; });
addEventListener("appinstalled", () => { $("install").hidden = true; });
$("install").onclick = async () => { if (!installAsk) return; installAsk.prompt(); await installAsk.userChoice; installAsk = null; $("install").hidden = true; };

$("micBtn").onclick = micStart;
document.addEventListener("visibilitychange", () => { if (document.hidden) stopRun("The test stopped because the page was hidden."); else if (tuner || practising) keepAwake(); });
// Tap the version number to check for a newer one; tap again to load it
$("ver").textContent = "v" + VERSION;
let newVersion = "", verTimer = 0;
$("ver").onclick = async () => {
  const say = (t) => { $("ver").textContent = t; clearTimeout(verTimer); verTimer = setTimeout(() => { $("ver").textContent = "v" + VERSION; }, 4000); };
  if (newVersion) { location.reload(); return; }
  say("Checking...");
  try {
    const r = await fetch("version.json", { cache: "no-store" });
    if (!r.ok) throw new Error(r.status);
    const v = String((await r.json()).version), n = (x) => x.split(".").reduce((a, p) => a * 1000 + Number(p), 0);
    if (n(v) > n(VERSION)) {
      newVersion = v; clearTimeout(verTimer);
      const reg = "serviceWorker" in navigator && await navigator.serviceWorker.getRegistration();
      if (reg) reg.update().catch(() => {});
      $("ver").textContent = `Update to v${v}`; $("ver").classList.add("new");
    } else say(`v${VERSION} is the newest`);
  } catch (e) { say(navigator.onLine ? "Couldn't check, try again" : "Offline, can't check"); }
};
drawHome();
