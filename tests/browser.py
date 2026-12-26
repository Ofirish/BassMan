"""Runs the page in Chrome with a robot bass player: the page's own clicks and simulated plucks
are routed into a fake microphone 90 ms late. Not a real device. Usage: python3 tests/browser.py [shots-dir]"""
import sys, json, threading, http.server, functools, pathlib
from playwright.sync_api import sync_playwright
root = pathlib.Path(__file__).resolve().parent.parent
shots = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp/shots"); shots.mkdir(exist_ok=True)
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(H, directory=str(root)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{srv.server_port}/"
ROBOT = """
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
  window.__robot = (mistake) => { let step = "", from = ""; const S = [28,31,33,35,38,40,43,45,47,45,43,40,38,35,33,31];
    window.__timer = setInterval(() => { const run = document.getElementById("run"); if (!run || run.hidden) return;
      const b = document.getElementById("rBig"), g = document.getElementById("rGrid"), c = window.__ctx;
      const timed = document.getElementById("rBtns").hidden; if (timed && g.dataset.start && g.dataset.start !== from) { from = g.dataset.start; const beat = +g.dataset.beat;
        for (let i = 0; i < 32; i++) window.__pluck(S[i % 16] + (mistake && i === 5 ? 1 : 0), +from + i * beat + .01, beat * .9); }
      if (!timed && b.dataset.step !== step && document.getElementById("rBtns").hidden === false) { step = b.dataset.step; const m = +b.dataset.play; window.__pluck(mistake && step.startsWith("3-") ? m + 1 : m, c.currentTime + .25, .8); }
    }, 40); };
})();
"""
fails = []
def check(name, ok, info=""):
    print(("ok   " if ok else "FAIL ") + name, info); ok or fails.append(name)
with sync_playwright() as p:
    b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"])
    pg = b.new_context(viewport={"width": 1280, "height": 800}, accept_downloads=True).new_page()
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("console", lambda m: m.type == "error" and errs.append(m.text))
    pg.add_init_script(ROBOT); pg.goto(URL + "mic-test.html"); pg.wait_for_url("**/#mic"); pg.wait_for_timeout(400)
    pg.screenshot(path=str(shots / "start.png"))
    pg.click("#micBtn"); pg.wait_for_selector("#micOn:not([hidden])")
    pg.evaluate("__pluck(33, __ctx.currentTime + .1, 1.5)"); pg.wait_for_timeout(700)
    check("tuner shows A1", pg.inner_text("#tName") == "A1", pg.inner_text("#tName") + " " + pg.inner_text("#tCents"))
    # tuner: a low A, then in tune, then every string
    pg.click("#tuneBtn"); pg.wait_for_timeout(300); pg.screenshot(path=str(shots / "tuner-idle.png"))
    pg.evaluate("__pluck(32.7, __ctx.currentTime + .1, 9)"); pg.wait_for_timeout(1300)
    t = pg.inner_text("#uTitle") + " | " + pg.inner_text("#uHint") + " | " + pg.text_content("#uCents"); check("tuner: flat A says tighten", "Too low" in t and "Tighten the A" in t, t)
    for w, h, n in ((1280, 800, "tablet"), (844, 390, "phone"), (390, 844, "phone-tall"), (800, 1280, "tablet-tall")):
        pg.set_viewport_size({"width": w, "height": h}); pg.wait_for_timeout(200); pg.screenshot(path=str(shots / f"tuner-{n}.png"))
        o = pg.evaluate("[tune.scrollWidth-tune.clientWidth, tune.scrollHeight-tune.clientHeight]"); check(f"tuner fits {w}x{h}", o[0] <= 0 and o[1] <= 0, str(o))
    pg.set_viewport_size({"width": 1280, "height": 800}); pg.wait_for_timeout(8000)
    for m in (28, 33, 38, 43):
        pg.evaluate(f"__pluck({m}, __ctx.currentTime + .1, 2.2)"); pg.wait_for_timeout(2700)
    check("tuner: all four ticked", pg.locator(".pegs .done").count() == 4, pg.inner_text("#uHint")); pg.screenshot(path=str(shots / "tuner-done.png"))
    pg.click("#uClose"); check("tuner closes", not pg.is_visible("#tune"))
    if "--tuner" in sys.argv: check("no page errors", not errs, str(errs)); print("FAILED", fails); sys.exit(bool(fails))
    pg.evaluate("__robot(true)")
    pg.evaluate("""() => { window.__bad = []; setInterval(() => { const g = document.getElementById("rGrid"), run = document.getElementById("run"); if (run.hidden || !g.children.length) return;
      const now = g.querySelector(".now"), big = document.getElementById("rBig").textContent, w = document.querySelector("#rWhere b") || document.getElementById("rWhere"); if (!now || !/^[A-G]/.test(big)) return;
      const midi = STR[now.dataset.s][1] + +now.dataset.f; if (C.noteName(midi) !== big || where({ string: STR[now.dataset.s][0], fret: +now.dataset.f }) !== w.textContent) window.__bad.push([big, w.textContent, C.noteName(midi)]); }, 30); }""")
    def go(t, wait=120, shot=None, at=0):
        pg.click(f"[data-test={t}]")
        if shot:
            pg.wait_for_timeout(at)
            for w, h, n in ((1280, 800, "tablet"), (844, 390, "phone"), (390, 844, "phone-tall"), (800, 1280, "tablet-tall")):
                pg.set_viewport_size({"width": w, "height": h}); pg.wait_for_timeout(120); pg.screenshot(path=str(shots / f"{shot}-{n}.png"))
                over = pg.evaluate("(()=>{const r=document.getElementById('run');return [r.scrollWidth-r.clientWidth, r.scrollHeight-r.clientHeight]})()")
                check(f"{shot} fits {w}x{h}", over[0] <= 0 and over[1] <= 0, str(over))
            pg.set_viewport_size({"width": 1280, "height": 800})
        pg.wait_for_selector("#res:not([hidden])", timeout=wait * 1000)
        out = pg.inner_text("#sStamp") + " | " + pg.inner_text("#sLine") + " | " + pg.inner_text("#sNote")
        pg.screenshot(path=str(shots / f"result-{t}.png")); 
        if t in ("steady100", "notes"):
            pg.set_viewport_size({"width": 844, "height": 390}); pg.screenshot(path=str(shots / f"result-{t}-phone.png")); pg.set_viewport_size({"width": 1280, "height": 800})
        pg.click("#sDone"); return out
    r = go("delay"); check("device check", r.startswith("P") , r)
    r = go("notes", shot="prompt", at=700); check("every note, robot plays 1 wrong", "27 of 28" in r and r.startswith("P"), r)
    r = go("low"); check("lowest notes, robot plays 1 wrong", "23 of 24" in r, r)
    r = go("wrong"); check("wrong notes", "of 10 caught" in r and r.startswith("P"), r)
    r = go("steady100", shot="steady", at=8500); check("100 BPM, robot plays 1 wrong", "31 of 32 right" in r and r.startswith("P"), r)
    r = go("steady60"); check("60 BPM", "31 of 32 right" in r and r.startswith("P"), r)
    check("name, place and neck always agree", not pg.evaluate("window.__bad"), str(pg.evaluate("window.__bad.slice(0,3)")))
    pg.click("[data-test=low]"); pg.wait_for_timeout(2500); pg.click("#rStop"); pg.wait_for_timeout(200)
    check("stopping keeps the earlier result", "23 of 24" in pg.inner_text("#tests"))
    pg.check("#clips")
    with pg.expect_download() as d: pg.click("#save")
    f = json.loads(pathlib.Path(d.value.path()).read_text()); print("     file", d.value.suggested_filename, "attempts", len(f["attempts"]), "clips", len(f["clips"]["list"]))
    check("file has every attempt and the misread clips", len(f["attempts"]) == 7 and len(f["clips"]["list"]) >= 3)
    dl = next(a for a in f["attempts"] if a["test"] == "delay"); print("     delay", dl["typicalMs"], "range", dl["rangeMs"])
    st = next(a for a in f["attempts"] if a["test"] == "steady60"); print("     steady60 mean", st["meanMs"], "spread", st["spreadMs"], "clean", st["cleanScore"])
    pg.reload(); pg.wait_for_timeout(300); check("results survive a reload", "27 of 28" in pg.inner_text("#tests"))
    for w, h, n in ((1280, 800, "tablet"), (844, 390, "phone"), (390, 844, "phone-tall")):
        pg.set_viewport_size({"width": w, "height": h}); pg.wait_for_timeout(100); pg.screenshot(path=str(shots / f"home-{n}.png"), full_page=True)
        check(f"home has no sideways scroll {w}", pg.evaluate("document.documentElement.scrollWidth<=innerWidth"))
    # nobody plays: must stop itself, never pass
    pg.click("#micBtn"); pg.wait_for_selector("#micOn:not([hidden])"); pg.click("[data-test=steady100]"); pg.wait_for_selector("#res:not([hidden])", timeout=60000)
    r = pg.inner_text("#sStamp") + pg.inner_text("#sLine"); check("silence is not a pass", "tell" in r.lower(), r)
    check("no page errors", not errs, str(errs)); b.close()
print("FAILED: " + ", ".join(fails) if fails else "all passed"); sys.exit(bool(fails))
