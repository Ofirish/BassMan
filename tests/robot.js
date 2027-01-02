(() => {
  const AC = window.AudioContext, conn = AudioNode.prototype.connect;
  window.AudioContext = class extends AC { constructor(o) { super(o); const c = window.__ctx = this;
    c.__mic = c.createMediaStreamDestination(); c.__late = c.createDelay(1); c.__late.delayTime.value = 0.09; conn.call(c.__late, c.__mic);
    const n = c.createBuffer(1, c.sampleRate, c.sampleRate), d = n.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() - .5) * .003;
    const s = c.createBufferSource(); s.buffer = n; s.loop = true; conn.call(s, c.__mic); s.start(); } };
  AudioNode.prototype.connect = function (d, ...r) { if (d instanceof AudioDestinationNode && d.context.__late) { const g = d.context.createGain(); g.gain.value = .3; conn.call(this, g); conn.call(g, d.context.__late); } return conn.call(this, d, ...r); };
  navigator.mediaDevices.getUserMedia = async () => window.__ctx.__mic.stream;
  window.__pluck = (m, t, dur) => { const c = window.__ctx, f = 440 * 2 ** ((m - 69) / 12), o = c.createOscillator(), g = c.createGain();
    const k = new Float32Array(9), z = new Float32Array(9); [0, .25, .5, .5, .3, .25, .15, .1, .06].forEach((v, i) => k[i] = v);
    o.setPeriodicWave(c.createPeriodicWave(z, k)); o.frequency.value = f;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.2, t + .004); g.gain.setTargetAtTime(.05, t + .004, .35); g.gain.setValueAtTime(.05, t + dur - .03); g.gain.linearRampToValueAtTime(0, t + dur);
    conn.call(o, g); conn.call(g, c.__late); o.start(t); o.stop(t + dur + .01); };
  window.__robot = (mistake) => { let step = "", from = "";window.__mistake = mistake;
    window.__timer = setInterval(() => { const run = document.getElementById("run"); if (!run || run.hidden) { step = ""; return; }
      const b = document.getElementById("rBig"), g = document.getElementById("rGrid"), c = window.__ctx;
      const timed = document.getElementById("rBtns").hidden; if (timed && g.dataset.start && g.dataset.start !== from) { from = g.dataset.start; const beat = +g.dataset.beat;
        const seq = g.dataset.seq.split(",").map(Number); window.__played = seq.length; for (let i = 0; i < seq.length; i++) window.__pluck(seq[i] + (window.__mistake && i === 5 ? 1 : 0), +from + i * beat + .01, beat * .9); }
      if (!timed && b.dataset.step !== step && document.getElementById("rBtns").hidden === false) { step = b.dataset.step; const m = +b.dataset.play; window.__pluck(window.__mistake && step.startsWith("3-") ? m + 1 : m, c.currentTime + .25, .8); }
    }, 40); };
})();
