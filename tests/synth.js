// A simulated bass through a small tablet mic. Not a real bass: it only catches coding mistakes
// and obvious weaknesses, the tablet test decides.
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const hzOf = (m) => 440 * 2 ** ((m - 69) / 12);
// mic: corner in Hz of a 2nd-order low cut (small mics lose the bottom)
function addNote(buf, sr, t, midi, o = {}) {
  const { amp = 0.12, dur = 1.2, mic = 120, pluck = 0.28, rand = Math.random, release = 0.03 } = o;
  const f0 = hzOf(midi), B = 0.0001, s0 = Math.round(t * sr), n = Math.round(dur * sr);
  const parts = [];
  for (let k = 1; k <= 14; k++) {
    const f = f0 * k * Math.sqrt(1 + B * k * k);
    if (f > 4000) break;
    const x = (f / mic) ** 2, micG = x / Math.sqrt(1 + x * x);
    const g = (Math.abs(Math.sin(Math.PI * k * pluck)) / k ** 1.1) * micG;
    parts.push([f, g, rand() * 6.283, 0.9 / (1 + 0.25 * k)]);
  }
  const norm = Math.sqrt(parts.reduce((a, p) => a + p[1] * p[1], 0) / 2) || 1;
  for (let i = 0; i < n && s0 + i < buf.length; i++) {
    const s = i / sr; let v = 0;
    for (const p of parts) v += p[1] * Math.exp(-s / p[3]) * Math.sin(6.283185 * p[0] * s + p[2]);
    v *= Math.min(1, s / 0.004) * Math.min(1, (n - i) / (release * sr));
    if (s < 0.012) v += (rand() - 0.5) * norm * 1.5 * (1 - s / 0.012); // finger noise
    buf[s0 + i] += (v / norm) * amp;
  }
}
function addNoise(buf, amp, rand) { for (let i = 0; i < buf.length; i++) buf[i] += (rand() * 2 - 1) * amp; }
function addClick(buf, sr, t, amp, C, hz) {
  const s0 = Math.round(t * sr), L = Math.round(C.CLICK.sec * sr);
  for (let i = 0; i < L; i++) if (s0 + i < buf.length) buf[s0 + i] += amp * C.clickEnv(i / L) * Math.sin((6.283185 * (hz || C.CLICK.hz) * i) / sr);
}
function listen(C, buf, sr, opts) {
  const out = []; const c = C.makeCoach(sr, { onNote: (n) => out.push(n) }, opts);
  for (let i = 0; i < buf.length; i += 512) c.feed(buf.subarray(i, i + 512), i / sr);
  return out;
}
module.exports = { rng, addNote, addNoise, addClick, listen };
