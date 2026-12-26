"""Installability and offline use in Chrome. Another app's cache must survive; a wiped cache must refill."""
import sys, threading, http.server, functools, pathlib
from playwright.sync_api import sync_playwright
root = pathlib.Path(__file__).resolve().parent.parent
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
U = f"http://127.0.0.1:{srv.server_port}/"; bad = []
def ck(n, ok, i=""):
    print(("ok   " if ok else "FAIL ") + n, i); ok or bad.append(n)
with sync_playwright() as p:
    b = p.chromium.launch(); c = b.new_context(viewport={"width": 1280, "height": 800}); pg = c.new_page()
    pg.goto(U + "mic-test.html"); pg.evaluate("caches.open('bass-gig-guide-v29').then(()=>1)"); pg.evaluate("navigator.serviceWorker.ready.then(()=>1)"); pg.wait_for_timeout(800)
    cdp = c.new_cdp_session(pg); e = [x for x in cdp.send("Page.getInstallabilityErrors")["installabilityErrors"] if x["errorId"] != "in-incognito"]; ck("installable", not e, str(e))
    m = cdp.send("Page.getAppManifest"); ck("manifest has no errors", not m["errors"], str(m["errors"]))
    ck("guide's cache untouched", "bass-gig-guide-v29" in pg.evaluate("caches.keys()"))
    pg.evaluate("caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('bassman-')).map(x=>caches.delete(x))))"); pg.reload(); pg.wait_for_timeout(1200)
    c.set_offline(True); srv.shutdown(); srv.server_close(); pg.goto(U); pg.wait_for_url("**/mic-test.html"); pg.wait_for_timeout(500)
    ck("opens offline after its cache was wiped", pg.locator("#tests li").count() == 7 and pg.evaluate("document.fonts.check('20px Anton')"), pg.inner_text("#ver"))
    pg.evaluate("document.getElementById('install').hidden=false")
    for w, h in ((1280, 800), (844, 390), (390, 844), (800, 1280)):
        pg.set_viewport_size({"width": w, "height": h}); pg.screenshot(path=f"/tmp/shots/inst-{w}.png"); ck(f"header fits {w}x{h}", pg.evaluate("document.documentElement.scrollWidth<=innerWidth"))
sys.exit(bool(bad))
