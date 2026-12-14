// Cache de l'interface ; les données (data/) passent toujours par le réseau, avec repli sur le cache hors ligne.
const CACHE = "mods-swgoh-v2";
const SHELL = ["./", "index.html", "style.css", "app.js", "optim.js", "manifest.webmanifest", "icons/icon-192.png"];
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL))); self.skipWaiting(); });
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== CACHE).map(x => caches.delete(x)))));
  self.clients.claim();
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => {
    const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request.url.split("?")[0], copy)); return r;
  }).catch(() => caches.match(e.request.url.split("?")[0])));
});
