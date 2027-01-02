"""Skip, settings, full screen, both silent practices, history and backups."""
import sys, json, threading, http.server, functools, pathlib
from playwright.sync_api import sync_playwright
root = pathlib.Path(__file__).resolve().parent.parent
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(H, directory=str(root)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
U = f"http://127.0.0.1:{srv.server_port}/"; bad = []; S = "/tmp/shots/"; pathlib.Path(S).mkdir(exist_ok=True)
SIZES = ((1280, 800, "tablet"), (844, 390, "phone"), (390, 844, "phone-tall"), (800, 1280, "tablet-tall"))
def ck(n, ok, i=""):
    print(("ok   " if ok else "FAIL ") + n, i, flush=True); ok or bad.append(n)
FAKE = """window.__audio=0;const A=AudioContext;AudioContext=class extends A{constructor(o){super(o);window.__audio++}};
navigator.mediaDevices.getUserMedia=async()=>{window.__mic=1;throw new DOMException('x','NotAllowedError')}"""
with sync_playwright() as p:
    b = p.chromium.launch(); c = b.new_context(viewport={"width": 1280, "height": 800}, accept_downloads=True); pg = c.new_page()
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e))); pg.on("console", lambda m: m.type == "error" and errs.append(m.text))
    pg.add_init_script(FAKE)
    def sizes(name, sel=None):
        for w, h, n in SIZES:
            pg.set_viewport_size({"width": w, "height": h}); pg.wait_for_timeout(100); pg.screenshot(path=f"{S}{name}-{n}.png")
            o = pg.evaluate("s=>{const e=s?document.querySelector(s):document.documentElement;return [e.scrollWidth-e.clientWidth,s?e.scrollHeight-e.clientHeight:0]}", sel)
            ck(f"{name} fits {w}x{h}", o[0] <= 0 and (o[1] <= 0 or sel == "#settings"), str(o))
        pg.set_viewport_size({"width": 1280, "height": 800})
    pg.goto(U); pg.wait_for_timeout(300)
    ck("first visit opens calibration", pg.is_visible("#home") and pg.is_visible("#skipBtn")); sizes("calib")
    pg.click("#skipBtn"); pg.wait_for_timeout(150); ck("skip opens practice", pg.is_visible("#practice") and not pg.is_visible("#home")); sizes("practice")
    pg.click("#full"); pg.wait_for_timeout(300); ck("full screen on", pg.evaluate("!!document.fullscreenElement") and "Exit" in pg.inner_text("#full"))
    pg.click("#setBtn"); pg.click("#sMic"); pg.wait_for_timeout(200)
    ck("settings opens calibration, still full screen", pg.is_visible("#home") and pg.evaluate("!!document.fullscreenElement"))
    pg.go_back(); pg.wait_for_timeout(200); ck("back returns to practice", pg.is_visible("#practice"))
    pg.click("#full"); pg.wait_for_timeout(300); ck("full screen off", not pg.evaluate("!!document.fullscreenElement"))
    pg.click("#setBtn"); sizes("settings", "#settings"); pg.click("#setClose")
    r = pg.evaluate("""Object.values(SCALES).map(s=>{const r=s.seq[0].midi%12,want=s.id.includes('minor')?[0,3,5,7,10]:[0,2,4,7,9];
      return [s.name,s.seq.length===16,s.seq.every(n=>want.includes((n.midi-r+120)%12)&&s.frets.includes(n.f)),pcName(s.seq[0].midi)===s.name[0],s.seq.slice(0,9).every((n,i,a)=>!i||n.midi>a[i-1].midi)]})""")
    ck("8 scales have the right notes and frets", len(r) == 8 and all(all(x[1:]) for x in r), str(r))
    def tap(wrong):
        pg.click("#tapGo")
        for i in range(15):
            pg.wait_for_function("document.getElementById('pSay').textContent.startsWith('Tap a')", timeout=5000)
            pc = int(pg.get_attribute("#pBig", "data-pc")); w = i < wrong
            if i == 0 and wrong:
                ck("every fret is visible", pg.evaluate("[...document.querySelectorAll('#neck button')].every(b=>getComputedStyle(b).backgroundColor!=='rgba(0, 0, 0, 0)')")); sizes("taps", "#play")
            pg.evaluate("([pc,w])=>{[...document.querySelectorAll('#neck button')].find(b=>((STR[b.dataset.s][1]+ +b.dataset.f)%12===pc)!==w).click()}", [pc, w])
            if i == 0 and wrong: pg.screenshot(path=S + "taps-wrong.png")
        pg.wait_for_selector("#pBtns button")
    tap(2); ck("13 taps is not a pass", "13 of 15" in pg.inner_text("#pBig") and "+1 XP" in pg.inner_text("#pSay"), pg.inner_text("#pSay")); sizes("taps-done", "#play"); pg.click("#pStop")
    tap(0); ck("15 taps pass", "Pass" in pg.inner_text("#pSay") and "+3 XP" in pg.inner_text("#pSay")); pg.click("#pStop")
    pg.click("#playGo"); pg.click("#pPlay"); pg.wait_for_timeout(700); pg.click("#pStop"); ck("stopping early earns nothing", "4 XP" in pg.inner_text("#xpText"))
    for _ in range(10): pg.click("#faster")
    ck("tempo stops at 160", pg.inner_text("#bpm") == "160 BPM" and not pg.is_enabled("#faster"))
    pg.click("#playGo"); pg.click("#pPlay"); pg.wait_for_timeout(5200); sizes("play", "#play"); pg.wait_for_selector("#pBtns button", timeout=20000); sizes("play-done", "#play")
    ck("silent practice made no sound and never asked for the mic", pg.evaluate("window.__audio") == 0 and not pg.evaluate("window.__mic"))
    pg.click("text=Slower, 150"); pg.wait_for_timeout(400); pg.click("#pStop")
    ck("one run logged, 9 XP", "9 XP" in pg.inner_text("#xpText") and pg.inner_text("#bpm") == "150 BPM", pg.inner_text("#xpText"))
    pg.check("#clickOn"); pg.click("#playGo"); pg.click("#pPlay"); pg.wait_for_selector("#pBtns button", timeout=25000); ck("click sound works when switched on", pg.evaluate("window.__audio") == 1)
    pg.click("#pStop"); ck("Done without an answer earns nothing", "9 XP" in pg.inner_text("#xpText"))
    pg.click("#setBtn")
    with pg.expect_download() as d: pg.click("#sSave")
    f = pathlib.Path(d.value.path()).read_bytes(); j = json.loads(f)
    ck("backup has the history", [e["type"] for e in j["events"]] and sorted(e["type"] for e in j["events"]) == ["run", "taps", "taps"])
    pg.reload(); pg.wait_for_timeout(400); ck("reopens on practice with progress", pg.is_visible("#practice") and "9 XP" in pg.inner_text("#xpText"))
    t = c.new_page(); t.add_init_script(FAKE); t.goto(U); t.wait_for_timeout(300); ck("later visits skip calibration", t.is_visible("#practice"))
    t.click("#setBtn"); t.click("#sTune"); t.wait_for_timeout(400); ck("tuner with a blocked mic explains itself", t.is_visible("#micMsg") and "blocked" in t.inner_text("#micMsg"))
    q = b.new_context(viewport={"width": 390, "height": 844}).new_page(); q.goto(U); q.wait_for_timeout(300); q.click("#skipBtn"); q.wait_for_timeout(150)
    for want, body in (("Added 3", f), ("already here", f), ("isn't a BassMan backup", b"nope")):
        q.click("#setBtn"); q.set_input_files("#sFile", files=[{"name": "b.json", "mimeType": "application/json", "buffer": body}]); q.wait_for_timeout(300)
        ck("second device: " + want, want in q.inner_text("#sMsg"), q.inner_text("#sMsg")); q.click("#setClose")
    ck("second device has 9 XP", "9 XP" in q.inner_text("#xpText"))
    ck("no page errors", not errs, str(errs))
print("FAILED " + str(bad) if bad else "all passed"); sys.exit(bool(bad))
