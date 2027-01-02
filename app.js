"use strict";
/* Practice pages that need no mic, settings, full screen, and the history log.
   Shares $, C, STR, range, scheduleClicks, keepAwake and friends with mic-test.js. */

/* ---- history log: the only source of truth. Events are added, never changed or removed ---- */
const RULES = { version: 1, selfXp: 5, tapPassXp: 3, tapXp: 1, tapPass: 14 };
let events = [], db = null;
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + "-" + Math.random().toString(36).slice(2));
const prefs = { scale: "scale:minorPent:E", bpm: 60, click: false, start: "mic", device: "", listening: { lowNotes: "normal", quiet: "normal" } };
try { Object.assign(prefs, JSON.parse(localStorage.getItem("bassman-prefs")) || {}); } catch (e) { /* defaults */ }
if (!prefs.device) prefs.device = uuid();
function savePrefs() { try { localStorage.setItem("bassman-prefs", JSON.stringify(prefs)); } catch (e) { /* storage is off */ } }
savePrefs();
C.setListening(prefs.listening);
const dbReady = new Promise((res, rej) => {
  const q = indexedDB.open("bassman", 1);
  q.onupgradeneeded = () => q.result.createObjectStore("events", { keyPath: "id" });
  q.onsuccess = () => {
    db = q.result;
    const g = db.transaction("events").objectStore("events").getAll();
    g.onsuccess = () => { events = g.result; res(); };
    g.onerror = () => rej(g.error);
  };
  q.onerror = () => rej(q.error);
});
function putEvents(list) {
  return dbReady.then(() => new Promise((res, rej) => {
    const t = db.transaction("events", "readwrite");
    list.forEach((e) => t.objectStore("events").put(e));
    t.oncomplete = res;
    t.onabort = t.onerror = () => rej(t.error);
  }));
}
const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
async function log(e) {
  const now = new Date();
  const ev = { id: uuid(), v: 1, at: now.toISOString(), day: localDay(now), device: prefs.device, rules: RULES.version, ...e };
  await dbReady.catch(() => {});
  events.push(ev);
  try {
    await putEvents([ev]);
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  } catch (err) { $("pMsg").textContent = "This browser could not store your practice. Save a backup from Settings before closing the app."; }
  return ev;
}
const xpOf = (e) => (e.type === "run" && e.source === "self" ? RULES.selfXp : e.type === "taps" ? (e.passed ? RULES.tapPassXp : RULES.tapXp) : 0);
const totalXp = () => events.reduce((a, e) => a + xpOf(e), 0);
const levelAt = (n) => 250 * (n - 1) ** 2;

/* ---- the 8 scales of region 1, as one movable shape each ---- */
const ROOTS = [["E", 0], ["A", 5], ["D", 10], ["G", 3]]; // the root's fret on the E string
const SHAPES = { // [string, frets above the root's fret], 9 notes up
  minorPent: { name: "minor pentatonic", up: [[0, 0], [0, 3], [1, 0], [1, 2], [2, 0], [2, 2], [3, 0], [3, 2], [3, 4]] },
  majorPent: { name: "major pentatonic", up: [[0, 0], [0, 2], [1, -1], [1, 2], [2, -1], [2, 2], [2, 4], [3, 1], [3, 4]] }
};
const OPEN_MAJOR = [[0, 0], [0, 2], [0, 4], [1, 2], [1, 4], [2, 2], [2, 4], [3, 1], [3, 4]]; // nothing sits below the nut
const SCALES = {};
Object.entries(SHAPES).forEach(([type, s]) => ROOTS.forEach(([key, r]) => {
  const up = (type === "majorPent" && r === 0 ? OPEN_MAJOR : s.up).map(([st, f]) => ({ s: st, f: r + f, midi: STR[st][1] + r + f }));
  const first = type === "majorPent" && r ? r - 1 : r;
  const id = `scale:${type}:${key}`;
  SCALES[id] = { id, name: `${key} ${s.name}`, seq: up.concat(up.slice(1, 8).reverse()), frets: range(first, first + 5) };
}));
if (!SCALES[prefs.scale]) prefs.scale = "scale:minorPent:E";
const pcName = (midi) => C.noteName(midi).replace(/\d+$/, "");
const scaleNow = () => SCALES[prefs.scale];

function drawPractice() {
  const xp = totalXp(), n = Math.floor(Math.sqrt(xp / 250)) + 1, a = levelAt(n), b = levelAt(n + 1);
  $("lvlName").textContent = "Level " + n;
  $("xpText").textContent = `${xp} XP. Level ${n + 1} starts at ${b}.`;
  $("xpBar").style.width = ((xp - a) / (b - a)) * 100 + "%";
  $("scales").innerHTML = "";
  Object.values(SCALES).forEach((s) => {
    const best = Math.max(-1, ...events.filter((e) => e.type === "taps" && e.exercise === s.id).map((e) => e.right));
    const el = document.createElement("button");
    el.innerHTML = `<b>${s.name}</b>${best < 0 ? "Not tapped yet" : `Best taps: ${best} of 15`}`;
    el.dataset.scale = s.id;
    el.setAttribute("aria-pressed", s.id === prefs.scale);
    el.onclick = () => { prefs.scale = s.id; savePrefs(); drawPractice(); document.querySelector(`[data-scale="${s.id}"]`).focus(); };
    $("scales").append(el);
  });
  $("bpm").textContent = prefs.bpm + " BPM";
  $("slower").disabled = prefs.bpm <= 40;
  $("faster").disabled = prefs.bpm >= 160;
  $("clickOn").checked = prefs.click;
  $("skipBtn").textContent = store.attempts.length ? "Go to practice" : "Skip to practice";
}
function setBpm(v) { prefs.bpm = Math.max(40, Math.min(160, v)); savePrefs(); drawPractice(); }
$("slower").onclick = () => setBpm(prefs.bpm - 10);
$("faster").onclick = () => setBpm(prefs.bpm + 10);
$("clickOn").onchange = () => { prefs.click = $("clickOn").checked; savePrefs(); };

/* ---- the neck: G on top, like a tab ---- */
function drawNeck(scale, onTap, into) {
  const n = into || $("neck"), cells = new Map();
  n.innerHTML = "";
  n.style.gridTemplateColumns = `1.6em repeat(${scale.frets.length}, minmax(0, 1fr))`;
  for (let s = 3; s >= 0; s--) {
    n.insertAdjacentHTML("beforeend", `<span class="st">${STR[s][0]}</span>`);
    scale.frets.forEach((f) => {
      const b = document.createElement("button");
      b.style.setProperty("--g", 6 - s + "px");
      if (!f) b.className = "open";
      b.setAttribute("aria-label", `${STR[s][0]} string, ${f ? "fret " + f : "open"}`);
      b.dataset.s = s;
      b.dataset.f = f;
      if (onTap) b.onclick = () => onTap(s, f, b);
      else b.tabIndex = -1;
      cells.set(s + ":" + f, b);
      n.append(b);
    });
  }
  n.insertAdjacentHTML("beforeend", "<span></span>" + scale.frets.map((f) => `<span class="fr">${f || "open"}</span>`).join(""));
  return cells;
}

/* ---- running a practice ---- */
let job = null;
const wait = (ms) => new Promise((res, rej) => {
  const j = job, id = setTimeout(res, ms);
  j.stop = () => { clearTimeout(id); rej(new Stopped()); };
});
async function practise(title, fn) {
  if (job || run || tuner) return;
  job = { stop: null, done: false };
  practising = true;
  $("pPlay").hidden = $("pOver").hidden = true;
  $("page").inert = true;
  $("play").hidden = false;
  $("pTitle").textContent = title;
  $("pBar").style.width = "0";
  $("pBtns").innerHTML = $("pMsg").textContent = $("pBig").textContent = $("pSay").textContent = "";
  $("pSay").className = "say";
  $("pStop").textContent = "Stop";
  $("pStop").focus();
  keepAwake();
  let again = null;
  try { again = await fn(); } catch (e) { if (!(e instanceof Stopped)) $("pMsg").textContent = "Something went wrong: " + e.message; }
  job = null;
  practising = false;
  killClicks();
  if (lock) { lock.release().catch(() => {}); lock = null; }
  $("play").hidden = true;
  $("page").inert = false;
  drawPractice();
  if (again) again();
}
const stopJob = () => { if (job && job.stop) job.stop(); };
$("pStop").onclick = stopJob;
document.addEventListener("visibilitychange", () => { if (document.hidden && job && !job.done) { if (job.pause) job.pause(); else stopJob(); } });
// Shows the choices after a run and waits for one
function choose(list) {
  job.done = true;
  $("pStop").textContent = "Done";
  return new Promise((res, rej) => {
    job.stop = () => rej(new Stopped());
    list.forEach(([text, value], i) => {
      const b = document.createElement("button");
      b.textContent = text;
      if (!i) b.className = "go";
      b.onclick = () => res(value);
      $("pBtns").append(b);
      if (!i) b.focus();
    });
  });
}

function tapFrets() {
  const sc = scaleNow(), TOTAL = 15;
  practise(`Tap the frets: ${sc.name}`, async () => {
    const pcs = [...new Set(sc.seq.map((n) => n.midi % 12))];
    const midiAt = (b) => STR[b.dataset.s][1] + Number(b.dataset.f);
    let right = 0, last = -1, answer = null;
    const cells = drawNeck(sc, (s, f, b) => answer && answer(b));
    for (let i = 0; i < TOTAL; i++) {
      let pc;
      do pc = pcs[Math.floor(Math.random() * pcs.length)]; while (pc === last);
      last = pc;
      const want = pcName(pc + 24);
      cells.forEach((b) => { b.classList.remove("good", "bad"); b.textContent = ""; });
      $("pBig").textContent = want;
      $("pBig").dataset.pc = pc;
      $("pSay").className = "say";
      $("pSay").textContent = `Tap ${/^[AEF]/.test(want) ? "an" : "a"} ${want} anywhere here`;
      const b = await new Promise((res, rej) => { answer = res; job.stop = () => rej(new Stopped()); });
      answer = null;
      const got = midiAt(b), ok = got % 12 === pc;
      b.textContent = pcName(got);
      b.classList.add(ok ? "good" : "bad");
      if (ok) right++;
      else cells.forEach((x) => { if (midiAt(x) % 12 === pc) { x.classList.add("good"); x.textContent = want; } });
      $("pSay").className = "say " + (ok ? "ok" : "no");
      $("pSay").textContent = ok ? "Right" : `That is ${pcName(got)}. ${want} is in green.`;
      $("pBar").style.width = ((i + 1) / TOTAL) * 100 + "%";
      await wait(ok ? 450 : 1700);
    }
    const passed = right >= RULES.tapPass;
    const ev = await log({ type: "taps", exercise: sc.id, right, total: TOTAL, passed });
    $("pBig").textContent = `${right} of ${TOTAL}`;
    $("pSay").className = "say " + (passed ? "ok" : "");
    $("pSay").textContent = `${passed ? "Pass" : `${RULES.tapPass} is a pass`}. +${xpOf(ev)} XP`;
    cells.forEach((x) => {
      x.classList.remove("good", "bad");
      if (pcs.includes(midiAt(x) % 12)) { x.classList.add("note"); x.textContent = pcName(midiAt(x)); } else x.textContent = "";
    });
    return choose([["Tap again", tapFrets], ["Play this scale", () => playAlong(false)]]);
  });
}

// Opens paused, so the neck can be used for free practice; auto starts right away (after a finished run)
function playAlong(auto) {
  const sc = scaleNow(), bpm = prefs.bpm, beat = 60 / bpm, seq = sc.seq.concat(sc.seq), N = seq.length, IN = 4;
  const spot = (n) => where({ string: STR[n.s][0], fret: n.f });
  practise(`${sc.name}, ${bpm} BPM`, async () => {
    const cells = drawNeck(sc, null), cell = (n) => cells.get(n.s + ":" + n.f);
    sc.seq.forEach((n) => { cell(n).classList.add("note"); cell(n).textContent = pcName(n.midi); });
    cell(seq[0]).classList.add("next");
    $("pBig").textContent = "Ready";
    $("pSay").textContent = `Starts on ${spot(seq[0])}. Count-in is 4 beats.`;
    const loud = prefs.click;
    let at = 0, playing = !!auto, wake = null; // at: the note to play next
    const buttons = () => { $("pPlay").textContent = playing ? "Pause" : "Play"; $("pOver").hidden = playing || !at; job.done = !playing; };
    const setPlaying = (on) => { playing = on; buttons(); if (on && wake) wake(); };
    const show = (k) => {
      const next = seq[k + 1];
      cells.forEach((b) => b.classList.remove("now", "next"));
      if (next) cell(next).classList.add("next");
      cell(seq[k]).classList.add("now");
      $("pBig").textContent = pcName(seq[k].midi);
      $("pSay").innerHTML = `<b>${spot(seq[k])}</b><span class="nx">${next ? `then ${pcName(next.midi)}, ${spot(next)}` : "last note"}</span>`;
      $("pBar").style.width = ((k + 1) / N) * 100 + "%";
    };
    $("pPlay").hidden = false;
    $("pPlay").onclick = () => setPlaying(!playing);
    $("pOver").onclick = () => { at = 0; $("pBar").style.width = "0"; setPlaying(true); };
    job.pause = () => setPlaying(false);
    buttons();
    $("pPlay").focus();
    while (at < N) {
      if (!playing) {
        killClicks();
        if (at) show(at);
        $("pBig").textContent = at ? "Paused" : "Ready";
        $("pSay").innerHTML = `<b>Practise freely, nothing is running</b><span class="nx">Play ${at ? "goes on from" : "starts on"} ${pcName(seq[at].midi)}, ${spot(seq[at])}, after 4 beats</span>`;
        await new Promise((res, rej) => { wake = res; job.stop = () => rej(new Stopped()); });
        wake = null;
        continue;
      }
      if (loud) { ctx = ctx || new AudioContext({ latencyHint: "interactive" }); await ctx.resume(); }
      const clock = loud ? () => ctx.currentTime - (ctx.outputLatency || 0) : () => performance.now() / 1000;
      const from = at, t0 = (loud ? ctx.currentTime : clock()) + 0.3 + IN * beat; // when note "from" is due
      if (loud) scheduleClicks(range(-IN, N - 1 - from).map((i) => t0 + i * beat), 4);
      cells.forEach((b) => b.classList.remove("now", "next"));
      cell(seq[from]).classList.add("next");
      $("pSay").innerHTML = `<b>Count-in</b><span class="nx">then ${pcName(seq[from].midi)}, ${spot(seq[from])}</span>`;
      for (let shown = -99; playing; ) {
        const i = Math.floor((clock() - t0) / beat);
        if (from + i >= N) { at = N; break; }
        if (i !== shown && i >= -IN) {
          shown = i;
          if (i < 0) $("pBig").textContent = i + IN + 1;
          else { at = from + i; show(at); }
        }
        await wait(10);
      }
    }
    $("pPlay").hidden = $("pOver").hidden = true;
    cells.forEach((b) => b.classList.remove("now", "next"));
    $("pBig").textContent = "Done";
    $("pSay").textContent = "Did you play it?";
    const go = (d) => () => { setBpm(bpm + d); playAlong(true); };
    const list = [[bpm < 160 ? `Clean, try ${bpm + 10}` : "Clean, again", { played: true, next: go(bpm < 160 ? 10 : 0) }], ["Not clean, again", { played: true, next: go(0) }]];
    if (bpm > 40) list.push([`Slower, ${bpm - 10}`, { played: true, next: go(-10) }]);
    list.push(["Played it, finish", { played: true, next: null }]);
    const pick = await choose(list);
    // self-reported on purpose: no clean score, no medals, no tempo unlocks
    if (pick.played) await log({ type: "run", setId: null, source: "self", exercise: sc.id, bpm, notesPerClick: 1, expected: N, cleanScore: null });
    return pick.next;
  });
}
$("tapGo").onclick = tapFrets;
$("playGo").onclick = () => playAlong(false);

/* ---- moving around: one page, so full screen stays on ---- */
function showView() {
  const mic = location.hash === "#mic" || (location.hash !== "#practice" && prefs.start === "mic");
  $("home").hidden = !mic;
  $("practice").hidden = mic;
  drawPractice();
  scrollTo(0, 0);
}
function goTo(view) { if (location.hash === "#" + view) showView(); else location.hash = view; }
addEventListener("hashchange", () => {
  stopRun("");
  stopJob();
  tunerClose();
  if (!$("res").hidden) $("sDone").click();
  if ($("settings").open) $("settings").close();
  showView();
});
$("skipBtn").onclick = () => { prefs.start = "practice"; savePrefs(); goTo("practice"); };

/* ---- full screen ---- */
$("full").hidden = $("sFull").hidden = !document.fullscreenEnabled;
async function toggleFull() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen({ navigationUI: "hide" });
  } catch (e) { $("full").textContent = "Full screen isn't available"; $("full").disabled = true; }
}
document.addEventListener("fullscreenchange", () => {
  const on = !!document.fullscreenElement;
  $("full").textContent = on ? "Exit full screen" : "Full screen";
  $("sFull").innerHTML = on ? "<b>Exit full screen</b>Show the browser and system bars again." : "<b>Full screen</b>Hide the browser and system bars.";
});
$("full").onclick = toggleFull;

/* ---- settings ---- */
$("setBtn").onclick = () => { $("sMsg").textContent = ""; $("settings").showModal(); };
$("setClose").onclick = () => $("settings").close();
$("settings").onclick = (e) => { if (e.target === $("settings")) $("settings").close(); };
$("sMic").onclick = () => { $("settings").close(); goTo("mic"); };
$("sTune").onclick = async () => { $("settings").close(); await tunerOpen(); if (!tuner) goTo("mic"); }; // the mic's message shows there
$("sAskBtn").onclick = () => { $("settings").close(); askOpen(); };
$("sFull").onclick = () => { $("settings").close(); toggleFull(); };
$("sSave").onclick = () => {
  const out = { app: "bassman", schema: 1, exportedAt: new Date().toISOString(), deviceId: prefs.device, events, exercises: [], settings: { theme: "posters", textSize: 100, medalBpm: [60, 80, 100], calendarDays: [0, 3] } };
  const a = document.createElement("a"), url = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: "application/json" }));
  a.href = url;
  a.download = `bassman-backup-${localDay(new Date())}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  $("sMsg").textContent = `Saved ${a.download} to Downloads.`;
};
$("sLoad").onclick = () => $("sFile").click();
$("sFile").onchange = async () => {
  const f = $("sFile").files[0];
  if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (!d || d.app !== "bassman" || !Array.isArray(d.events)) throw new SyntaxError("not a backup");
    await dbReady;
    const have = new Set(events.map((e) => e.id));
    const add = d.events.filter((e) => e && typeof e.id === "string" && !have.has(e.id) && have.add(e.id));
    await putEvents(add);
    events.push(...add);
    drawPractice();
    $("sMsg").textContent = add.length ? `Added ${add.length} entries.` : "Everything in that file is already here.";
  } catch (e) { $("sMsg").textContent = e instanceof SyntaxError ? "That file isn't a BassMan backup. Nothing was changed." : "The backup could not be stored: " + e.message; }
  $("sFile").value = "";
};

showView();
dbReady.then(drawPractice, () => { $("pMsg").textContent = "This browser is not storing practice history. Check that site data is allowed for this page."; });
