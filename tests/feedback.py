"""Repeating only what failed, and the Claude chat against a pretend API (no real key, nothing leaves this machine)."""
import sys, json, threading, http.server, functools, pathlib
from playwright.sync_api import sync_playwright
root = pathlib.Path(__file__).resolve().parent.parent
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(H, directory=str(root))); threading.Thread(target=srv.serve_forever, daemon=True).start()
U = f"http://127.0.0.1:{srv.server_port}/"; bad = []; S = "/tmp/shots/"; pathlib.Path(S).mkdir(exist_ok=True)
SIZES = ((1280, 800, "tablet"), (844, 390, "phone"), (390, 844, "phone-tall"), (800, 1280, "tablet-tall"))
def ck(n, ok, i=""):
    print(("ok   " if ok else "FAIL ") + n, i, flush=True); ok or bad.append(n)
with sync_playwright() as p:
    b = p.chromium.launch(args=["--autoplay-policy=no-user-gesture-required"]); c = b.new_context(viewport={"width": 1280, "height": 800}, accept_downloads=True); pg = c.new_page()
    errs = []; pg.on("pageerror", lambda e: errs.append(str(e)))
    sent = []; replies = []
    def api(route):
        q = route.request
        if q.method == "OPTIONS": return route.fulfill(status=200, headers={"access-control-allow-origin": "*", "access-control-allow-headers": "*"})
        sent.append((q.headers, json.loads(q.post_data))); st, body = replies.pop(0)
        route.fulfill(status=st, headers={"access-control-allow-origin": "*", "content-type": "application/json"}, body=json.dumps(body))
    c.route("https://api.anthropic.com/**", api)
    pg.add_init_script((root / "tests/robot.js").read_text()); pg.goto(U + "#mic"); pg.wait_for_timeout(300)
    def sizes(name, sel):
        for w, h, n in SIZES:
            pg.set_viewport_size({"width": w, "height": h}); pg.wait_for_timeout(120); pg.screenshot(path=f"{S}{name}-{n}.png")
            o = pg.evaluate("s=>{const e=s?document.querySelector(s):document.documentElement;return e.scrollWidth-e.clientWidth}", sel); ck(f"{name} fits {w}x{h}", o <= 0, str(o))
        pg.set_viewport_size({"width": 1280, "height": 800})
    pg.click("#micBtn"); pg.wait_for_selector("#micOn:not([hidden])"); pg.evaluate("__robot(true)")
    def run(sel):
        pg.click(sel); pg.wait_for_selector("#run:not([hidden])"); pg.wait_for_selector("#res:not([hidden])", timeout=120000); return pg.inner_text("#sLine")
    run("[data-test=delay]"); pg.click("#sDone")
    r = run("[data-test=low]"); ck("one note missed", "23 of 24" in r, r); ck("offers that one note", pg.inner_text("#sRepeat") == "Repeat 1 missed note", pg.inner_text("#sRepeat"))
    pg.evaluate("__mistake=false"); r = run("#sRepeat button"); ck("repeat fixes only that note", r.startswith("24 of 24 right, after repeating"), r)
    ck("nothing left to repeat", pg.locator("#sRepeat button").count() == 0); pg.click("#sDone")
    pg.evaluate("__mistake=true"); r = run("[data-test=steady100]"); ck("timed test: one bar to repeat", "31 of 32" in r and "4 notes" in pg.inner_text("#sRepeat"), pg.inner_text("#sRepeat")); sizes("repeat", "#res")
    pg.click("#sDone"); pg.evaluate("__mistake=false"); sizes("home-repeat", None)
    r = run("[data-repeat=steady100]"); ck("only 4 notes were played, full result", pg.evaluate("__played") == 4 and "32 of 32 right" in r and "after repeating" in r, r)
    at = pg.evaluate("store.attempts.map(a=>[a.test,a.round||1,(a.items||[]).length,(a.repeated||[]).join()])"); ck("first runs are kept, repeat is marked", [x[0] for x in at] == ["delay", "low", "low", "steady100", "steady100"] and at[4][3] == "4,5,6,7", str(at))
    # Claude
    ck("no call before a key and a message", not sent)
    pg.click("#sAsk"); ck("asks for a key first", pg.is_visible("#keyForm") and not pg.is_visible("#askMain")); sizes("key", "#ask")
    pg.fill("#keyIn", "sk-ant-test-123"); pg.click("#keyForm button"); ck("then the chat", pg.is_visible("#askMain") and "32 notes at 100" in pg.inner_text("#askAbout"))
    replies.append((401, {"type": "error", "error": {"type": "authentication_error", "message": "invalid x-api-key"}}))
    pg.fill("#askIn", "My tuner says E, you say B2"); pg.click("#askSend"); pg.wait_for_function("document.getElementById('askMsg').textContent")
    ck("bad key explained, message kept", "didn't accept" in pg.inner_text("#askMsg") and pg.input_value("#askIn").startswith("My tuner"), pg.inner_text("#askMsg"))
    replies.append((200, {"stop_reason": "tool_use", "content": [{"type": "thinking", "thinking": "", "signature": "x"}, {"type": "text", "text": "Your tuner is right. The mic heard the third overtone of your low E, which is a B2. Play these two again to check."},
        {"type": "tool_use", "id": "t1", "name": "offer_listening", "input": {"low_notes": "strong", "quiet": "normal"}}, {"type": "tool_use", "id": "t2", "name": "offer_retest", "input": {"notes": [{"string": "E", "fret": 0}, {"string": "A", "fret": 2}, {"string": "X", "fret": 99}]}}]}))
    pg.click("#askSend"); pg.wait_for_selector("#askLog .act"); h, q = sent[-1]
    ck("request is well formed", h.get("x-api-key") == "sk-ant-test-123" and h.get("anthropic-version") == "2023-06-01" and h.get("anthropic-dangerous-direct-browser-access") == "true" and len(q["messages"]) == 1 and q["model"] == "claude-sonnet-5-6")
    ck("results are included, key is not in the text", "32 notes at 100 BPM" in q["system"] and "sk-ant" not in json.dumps(q)); sizes("chat", "#ask")
    pg.click("text=Listen with"); ck("listening change applies", pg.evaluate("prefs.listening.lowNotes") == "strong")
    replies.append((200, {"stop_reason": "end_turn", "content": [{"type": "text", "text": "Good."}]}))
    pg.fill("#askIn", "done"); pg.click("#askSend"); pg.wait_for_function("document.querySelectorAll('#askLog .msg').length===4"); m = sent[-1][1]["messages"]
    ck("second turn reports on both buttons", [x["role"] for x in m] == ["user", "assistant", "user"] and m[1]["content"][0]["type"] == "thinking" and [x.get("tool_use_id") for x in m[2]["content"]] == ["t1", "t2", None] and "switched it on" in m[2]["content"][0]["content"])
    pg.click("text=these 2 notes"); pg.wait_for_selector("#run:not([hidden])"); pg.wait_for_selector("#res:not([hidden])", timeout=30000); ck("retest plays just those notes", "2 of 2 right" in pg.inner_text("#sLine"), pg.inner_text("#sLine")); pg.click("#sDone")
    with pg.expect_download() as d: pg.click("#save")
    t = pathlib.Path(d.value.path()).read_text(); f = json.loads(t); ck("results file has the feedback, not the key", len(f["feedback"]) == 2 and "B2" in f["feedback"][0]["player"] and "sk-ant" not in t)
    pg.click("#setBtn")
    with pg.expect_download() as d: pg.click("#sSave")
    ck("backup has no key", "sk-ant" not in pathlib.Path(d.value.path()).read_text()); pg.click("#setClose")
    pg.reload(); pg.wait_for_timeout(300); pg.click("#askBtn"); ck("key is remembered", pg.is_visible("#askMain")); pg.click("summary"); pg.click("#lisReset"); ck("listening can be reset", pg.evaluate("prefs.listening.lowNotes") == "normal")
    pg.click("#keyDrop"); ck("key can be removed", pg.is_visible("#keyForm") and pg.evaluate("localStorage.getItem('bassman-claude-key')") is None)
    ck("no page errors", not errs, str(errs))
print("FAILED " + str(bad) if bad else "all passed"); sys.exit(bool(bad))
