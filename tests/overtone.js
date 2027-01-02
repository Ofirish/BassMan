// "My tuner says E, you say B2": a small mic can lose the bottom of a low note and hear mostly its 3rd overtone.
// Usage: node tests/overtone.js [other coach.js]
const S = require("./synth.js"), SR = 48000, C = require(process.argv[2] ? require("path").resolve(process.argv[2]) : "../coach.js");
const mix = { "3rd overtone, strong": [0.02, 0.1, 1, 0.12, 0.1, 0.3, 0.05], "3rd overtone, extreme": [0.01, 0.06, 1, 0.07, 0.06, 0.25, 0.04], "2nd overtone": [0.02, 1, 0.1, 0.5, 0.08, 0.15, 0.05], "2nd overtone, extreme": [0.01, 1, 0.045, 0.5, 0.045, 0.15, 0.03], "4th overtone": [0.02, 0.1, 0.1, 1, 0.1, 0.1, 0.08], "flat": [1, 0.8, 0.6, 0.4, 0.3, 0.2, 0.1], "pure": [1, 0.05, 0.02, 0, 0, 0, 0] };
let bad = 0;
function tone(b, t, m, amps, amp, r, dur) {
  const f0 = 440 * 2 ** ((m - 69) / 12), ph = amps.map(() => r() * 6.28), nrm = Math.sqrt(amps.reduce((a, x) => a + x * x, 0) / 2), s0 = Math.round(t * SR);
  for (let i = 0; i < dur * SR && s0 + i < b.length; i++) { const s = i / SR; let v = 0; amps.forEach((a, j) => { const k = j + 1; v += a * Math.exp(-s * (0.8 + 0.15 * k)) * Math.sin(6.283185 * f0 * k * Math.sqrt(1 + 1e-4 * k * k) * s + ph[j]); }); b[s0 + i] += ((v * amp) / nrm) * Math.min(1, s / 0.005); }
}
for (const [name, amps] of Object.entries(mix)) for (const ring of [0, 0.12]) {
  const lo = name.includes("overtone") ? 41 : 55, seen = {}; let good = 0, n = 0;
  for (let m = 28; m <= lo; m++) for (let seed = 1; seed <= 2; seed++) {
    const r = S.rng(m * 10 + seed), b = new Float32Array(SR * 1.5);
    S.addNoise(b, 0.0006, r);
    if (ring) tone(b, 0.05, [28, 33, 38, 43][(m + seed) % 4], mix.flat, 0.05 * ring, r, 1.4); // another open string rings along
    tone(b, 0.4, m, amps, 0.05, r, 1);
    const h = S.listen(C, b, SR).filter((x) => !x.weak && x.t > 0.3)[0]; n++;
    if (h && C.judge(m, h) === "right") good++; else { const k = C.noteName(m) + ">" + (h ? C.noteName(h.midi) : "-"); seen[k] = (seen[k] || 0) + 1; }
  }
  const ok = good / n >= 0.95; if (!ok) bad++;
  console.log(ok ? "ok   " : "FAIL ", name + (ring ? ", a string rings along" : ""), `${good}/${n}`, Object.keys(seen).slice(0, 8).join(" "));
}
console.log(bad ? bad + " FAILED" : "all passed"); process.exit(bad ? 1 : 0);
