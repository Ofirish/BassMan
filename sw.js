// Network first, so a new version shows up as soon as the tablet is online. Offline, the saved copy is used.
// Only BassMan's own caches are ever deleted: other apps share this github.io address.
const PREFIX = "bassman-";
const CACHE = PREFIX + "v0.6.5";
const FILES = ["./", "./index.html", "./mic-test.html", "./mic-test.js", "./app.js", "./claude.js", "./coach.js", "./manifest.webmanifest",
  "./fonts/anton-latin-400-normal.woff2", "./fonts/barlow-latin-500-normal.woff2", "./fonts/barlow-latin-700-normal.woff2",
  "./icons/icon-192.png", "./icons/icon-512.png", "./icons/maskable-512.png"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  if (e.request.url.includes("/version.json")) return; // the version check must always ask the server
  e.respondWith(
    fetch(e.request, { cache: "no-cache" }).then((res) => {
      if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(e.request, copy))); }
      return res;
    }).catch(() => caches.open(CACHE).then((c) => c.match(e.request, { ignoreSearch: true })).then((hit) => hit || Response.error()))
  );
});
// The page asks for this on every visit: if something wiped the saved copy, put it back.
self.addEventListener("message", (e) => {
  if (e.data === "refill") e.waitUntil(caches.open(CACHE).then(async (c) => { for (const f of FILES) if (!(await c.match(f))) await c.add(f).catch(() => {}); }));
});
