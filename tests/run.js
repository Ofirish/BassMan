const C = require("../coach.js"); const S = require("./synth.js");
const SR = 48000; let bad = 0;
const ok = (name, pass, info) => { if (!pass) bad++; console.log((pass ? "ok   " : "FAIL ") + name + (info ? "  " + info : "")); };
const SCALE = [28,31,33,35,38,40,43,45,47,45,43,40,38,35,33,31];

for (const mic of [40, 120, 200, 300]) {
  let good = 0, tot = 0; const miss = [];
  for (let seed = 1; seed <= 2; seed++) for (let m = 28; m <= 55; m++) {
    const r = S.rng(seed * 100 + m), b = new Float32Array(SR * 1.6);
    S.addNoise(b, 0.002, r); S.addNote(b, SR, 0.4, m, { mic, rand: r, pluck: 0.15 + 0.2 * r() });
    const h = S.listen(C, b, SR).filter((x) => !x.weak); tot++;
    if (h.length && h[0].midi === m) good++; else miss.push(C.noteName(m) + ">" + (h[0] ? C.noteName(h[0].midi) : "-"));
  }
  const line = `${good}/${tot} ${miss.slice(0, 8).join(" ")}`;
  ok(`note names, mic low cut ${mic} Hz`, good / tot >= 0.95, line);
}
function run(bpm, o = {}) {
  const r = S.rng(o.seed || 7), beat = 60 / bpm, N = o.n || 32, t0 = 1 + 4 * beat;
  const b = new Float32Array(Math.ceil(SR * (t0 + N * beat + 1))); S.addNoise(b, o.noise || 0.002, r);
  const lat = 0.08, exp = [];
  for (let i = -4; i < N; i++) S.addClick(b, SR, t0 + i * beat + lat, o.click ?? 0.2, C, i % 4 ? 0 : C.CLICK.accentHz);
  for (let i = 0; i < N; i++) {
    const midi = SCALE[i % 16]; exp.push({ midi, t: t0 + i * beat });
    const p = o.play ? o.play(i, midi, r) : { midi, ms: (r() - 0.5) * 30 };
    (Array.isArray(p) ? p : p ? [p] : []).forEach((q) => S.addNote(b, SR, t0 + i * beat + lat + q.ms / 1000, q.midi, { mic: 150, rand: r, dur: q.dur || (Array.isArray(p) ? 0.4 : beat * (o.legato || 0.95)), amp: 0.09 + 0.06 * r() }));
  }
  const h = S.listen(C, b, SR).map((x) => ({ ...x, t: x.t - lat }));
  return C.scoreRun(exp, h, beat);
}
const brief = (s) => `right ${s.right} onTime ${s.onTime} oct ${s.wrongOctave} soft ${s.softAttack} wrong ${s.wrong} missed ${s.missed} extra ${s.extra} mean ${s.meanMs?.toFixed(1)} spread ${s.spreadMs?.toFixed(1)} clean ${(s.cleanScore * 100).toFixed(0)}%`;
for (const bpm of [40, 60, 100, 160]) for (const legato of [0.95, 1.1]) {
  let worst = null; for (let seed = 1; seed <= 4; seed++) { const s = run(bpm, { seed, legato }); if (!worst || s.cleanScore < worst.cleanScore) worst = s; }
  ok(`steady run ${bpm} BPM${legato > 1 ? ", notes overlap" : ""}`, worst.extra <= 1 && worst.cleanScore >= 0.92, brief(worst));
}
{ const s = run(60, { play: () => null }); ok("speaker clicks alone are never heard as notes", s.missed === 32 && s.extra === 0, brief(s)); }
{ const s = run(60, { n: 20, play: (i, m) => ({ midi: i % 2 ? m + (i % 4 === 1 ? 1 : 2) : m, ms: 0 }) }); ok("10 wrong notes caught", s.wrong === 10 && s.right === 10, brief(s)); }
{ const s = run(60, { n: 16, play: (i, m) => ({ midi: i % 2 ? (m < 40 ? m + 12 : m - 12) : m, ms: 0 }) }); ok("8 wrong octaves caught", s.wrongOctave === 8 && s.right === 8, brief(s)); }
{ const s = run(60, { n: 16, play: (i, m) => (i % 4 === 2 ? [{ midi: m, ms: 0 }, { midi: m + 5, ms: 450, dur: 0.4 }] : { midi: m, ms: 0 }) }); ok("4 real extra notes counted", s.extra === 4, brief(s)); }
{ const s = run(60, { n: 16, play: (i, m) => ({ midi: m, ms: i % 2 ? 130 : 0 }) }); ok("late notes are half points", s.right === 16 && s.onTime === 8, brief(s)); }
{ // delay measurement, with an echo
  const r = S.rng(3), b = new Float32Array(SR * 14), T = []; S.addNoise(b, 0.004, r);
  const real = []; for (let i = 0; i < 20; i++) { const t = 0.5 + i * 0.6, d = 0.083 + r() * 0.003; T.push(t); real.push(d * 1000); S.addClick(b, SR, t + d, 0.05, C); S.addClick(b, SR, t + d + 0.021, 0.03, C); }
  T.push(13); const m = C.measureClicks(b, SR, 0, T, 0.45);
  const err = Math.max(...real.map((x, i) => (m[i] === null ? 99 : Math.abs(m[i] - x))));
  ok("click delay within 0.5 ms", err < 0.5, "worst error " + err.toFixed(2) + " ms"); ok("a missing click is reported as missing", m[20] === null);
}
{ // the rule in the plan: slow and clean beats fast and messy
  const xp = (s, bpm) => 100 * (s.expected / 16) * s.cleanScore ** 3 * (s.cleanScore >= 0.92 ? 1 + 0.05 * Math.max(0, Math.floor((bpm - 40) / 10)) : 1);
  const a = run(60, { n: 16 }), z = run(120, { n: 16, play: (i, m, r) => (i % 4 === 3 ? { midi: m + 1, ms: 0 } : { midi: m, ms: i % 2 ? 90 : 0 }) });
  ok("slow and clean earns more than fast and messy", xp(a, 60) > xp(z, 120) * 2, `${xp(a, 60).toFixed(0)} vs ${xp(z, 120).toFixed(0)} XP`);
}
{ // tuner: strings detuned by a known amount, read while they ring
  const make = (hz, mic, seed) => { const r = S.rng(seed), b = new Float32Array(SR * 1.5); S.addNoise(b, 0.002, r); S.addNote(b, SR, 0.2, 69 + 12 * Math.log2(hz / 440), { mic, rand: r, dur: 1.3 }); return b; };
  let worst = 0, none = 0, wrongStr = 0;
  C.STRINGS.forEach((s, i) => [-180, -35, -4, 0, 6, 40, 150].forEach((c, k) => [60, 200].forEach((mic) => {
    const b = make(440 * 2 ** ((s.midi - 69 + c / 100) / 12), mic, i * 9 + k + 1), co = C.makeCoach(SR, {}), got = [];
    for (let j = 0; j < SR; j += 512) { co.feed(b.subarray(j, j + 512), j / SR); if (j % 4096 === 0) { const h = co.readPitch(); if (h) got.push(h); } }
    if (!got.length) return none++;
    const a = C.tuneAdvice(C.median(got), null); if (a.string !== i) wrongStr++; else { const e = Math.abs(a.cents - c); worst = Math.max(worst, e); }
  })));
  ok("tuner reads all four strings within 3 cents", !none && !wrongStr && worst <= 3, `worst ${worst.toFixed(2)} cents, unread ${none}, wrong string ${wrongStr}`);
  const E = 440 * 2 ** (-41 / 12), at = (c) => E * 2 ** (c / 1200);
  ok("tuner hints point the right way", /^Tighten/.test(C.tuneAdvice(at(-30), null).hint) && /^Loosen/.test(C.tuneAdvice(at(30), null).hint) && C.tuneAdvice(at(2), null).state === "in" && C.tuneAdvice(at(500), 0).state === "other" && C.tuneAdvice(at(1203), 0).state === "in" && C.tuneAdvice(at(-300), 0).state === "low");
}
console.log(bad ? `\n${bad} FAILED` : "\nall passed"); process.exit(bad ? 1 : 0);
