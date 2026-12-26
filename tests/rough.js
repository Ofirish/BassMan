// A rougher simulated bass: sharp, noisy attacks, other strings humming along, mains hum, room echo.
// Usage: node tests/rough.js [path to another coach.js to compare]
const S = require("./synth.js"), SR = 48000;
const C = require(process.argv[2] ? require("path").resolve(process.argv[2]) : "../coach.js");
const SCALE = [28, 31, 33, 35, 38, 40, 43, 45, 47, 45, 43, 40, 38, 35, 33, 31], hz = (m) => 440 * 2 ** ((m - 69) / 12);
function pluck(b, t, m, o, r) {
  const f0 = hz(m), s0 = Math.round(t * SR), n = Math.round(o.dur * SR), P = [];
  for (let k = 1; k <= 12; k++) { const f = f0 * k * Math.sqrt(1 + 2e-4 * k * k), x = (f / o.mic) ** 2; P.push([f, (Math.abs(Math.sin(Math.PI * k * o.where)) / k) * (x / Math.sqrt(1 + x * x)) * (0.5 + r()), r() * 6.28, 0.8 / (1 + 0.3 * k)]); }
  const g = o.amp / (Math.sqrt(P.reduce((a, p) => a + p[1] ** 2, 0) / 2) || 1), ph = P.map((p) => p[2]); let lp = 0;
  for (let i = 0; i < n && s0 + i < b.length; i++) {
    const s = i / SR, bend = 2 ** ((o.bend * Math.exp(-s / 0.05)) / 1200); let v = 0;
    P.forEach((p, k) => { ph[k] += (6.283185 * p[0] * bend) / SR; v += p[1] * Math.exp(-s / p[3]) * Math.sin(ph[k]); });
    lp += 0.06 * ((r() - 0.5) * 8 - lp);
    b[s0 + i] += g * v * Math.min(1, s / 0.006) * Math.min(1, (n - i) / (0.03 * SR)) + o.amp * o.noise * lp * Math.exp(-s / 0.025);
  }
}
function room(b, amt) { [[0.017, 0.5], [0.031, 0.35], [0.053, 0.25], [0.089, 0.15]].forEach(([d, g]) => { const n = Math.round(d * SR); for (let i = b.length - 1; i >= n; i--) b[i] += b[i - n] * g * amt; }); }
function run(bpm, o, seed) {
  const r = S.rng(seed), beat = 60 / bpm, t0 = 1 + 4 * beat, N = 32, b = new Float32Array(Math.ceil(SR * (t0 + N * beat + 1))), exp = [];
  for (let i = 0; i < N; i++) {
    const midi = SCALE[i % 16], t = t0 + i * beat; exp.push({ midi, t });
    const amp = 0.05 + 0.07 * r();
    pluck(b, t + (r() - 0.5) * 0.04, midi, { ...o, amp, where: 0.1 + 0.25 * r(), dur: beat * 0.97 }, r);
    if (o.other) pluck(b, t, [28, 33, 38, 43][Math.floor(r() * 4)], { ...o, amp: amp * o.other, noise: 0, where: 0.3, dur: beat }, r);
  }
  room(b, o.room);
  if (o.gain) for (let i = 0; i < b.length; i++) b[i] = b[i] * o.gain + (r() - 0.5) * 0.0006;
  else for (let i = 0; i < b.length; i++) b[i] += (r() - 0.5) * 0.004 + o.hum * (Math.sin(314.16 * i / SR) + 0.7 * Math.sin(628.3 * i / SR));
  return C.scoreRun(exp, S.listen(C, b, SR), beat);
}
const cases = { "sharp noisy attack": { mic: 120, bend: 40, noise: 1.2, other: 0, room: 0, hum: 0 }, "small mic": { mic: 280, bend: 30, noise: 0.8, other: 0, room: 0.3, hum: 0 },
  "other strings ring": { mic: 150, bend: 25, noise: 0.6, other: 0.15, room: 0.3, hum: 0 }, "very quiet mic": { mic: 200, bend: 25, noise: 0.6, other: 0, room: 0.3, hum: 0, gain: 0.06 },
  "mains hum": { mic: 150, bend: 25, noise: 0.6, other: 0, room: 0.3, hum: 0.003 }, "all of it": { mic: 220, bend: 40, noise: 1.2, other: 0.15, room: 0.7, hum: 0.002 } };
let bad = 0;
for (const [name, o] of Object.entries(cases)) {
  const T = { right: 0, wrongOctave: 0, wrong: 0, missed: 0, extra: 0, softAttack: 0 }, seen = {}; let n = 0, worst = 0;
  for (const bpm of [40, 100]) for (let seed = 1; seed <= 2; seed++) {
    const s = run(bpm, o, seed); n += 32; worst = Math.max(worst, s.extra); for (const k in T) T[k] += s[k];
    s.beats.forEach((x) => { if (x.verdict !== "right") { const k = C.noteName(x.expected) + ">" + (x.heard === null ? x.verdict : C.noteName(x.heard)); seen[k] = (seen[k] || 0) + 1; } });
  }
  const ok = T.right / n >= 0.95 && worst <= 1; if (!ok) bad++;
  console.log(ok ? "ok   " : "FAIL ", name, `right ${T.right}/${n}`, JSON.stringify(T), "most extras in a run", worst, Object.entries(seen).slice(0, 6).map((x) => x.join("x")).join(" "));
}
console.log(bad ? bad + " FAILED" : "all passed"); process.exit(bad ? 1 : 0);
