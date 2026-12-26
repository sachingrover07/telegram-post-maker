// Offline support: page pehle internet se (taaki update turant mile), na mile toh save ki hui copy.
// Telegram API ki requests ko yeh chhoota bhi nahi.
const CACHE = "post-maker-v14";
const FILES = ["./", "./index.html", "./manifest.webmanifest", "./stocks.json",
  "./icons/icon-192.png", "./icons/icon-512.png", "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png", "./icons/favicon-32.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;

  if (req.mode === "navigate" || req.url.endsWith(".html") || req.url.endsWith("/")) {
    // Network first
    e.respondWith(fetch(req).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put("./index.html", copy));
      return res;
    }).catch(() => caches.match("./index.html")));
    return;
  }
  if (new URL(req.url).pathname.endsWith("/stocks.json")) {   // stock list: nayi pehle, internet na ho toh pichhli
    e.respondWith(fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req)));
    return;
  }
  // Icons/manifest: cache first
  e.respondWith(caches.match(req).then(hit => hit || fetch(req)));
});
