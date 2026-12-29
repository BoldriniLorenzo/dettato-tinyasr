// L'app intera, motore compreso, nella cache del browser: dopo la prima visita si apre senza rete.
// Il modello no: sta in IndexedDB e lo gestisce js/engine.worker.js.
// Se modifichi un file, cambia VERSION: i telefoni scaricheranno la copia nuova.
const VERSION = "1.0.0";
const CACHE = `dettato-${VERSION}`;
const FILES = [
  "./", "./index.html", "./app.css", "./manifest.webmanifest",
  "./js/app.js", "./js/config.js", "./js/download.js", "./js/engine.worker.js", "./js/mic.js", "./js/mic.worklet.js", "./js/pen.js", "./js/store.js",
  "./engine/tinyasr-relaxed.wasm", "./engine/tinyasr.wasm",
  "./fonts/dettato-titolo.woff2", "./fonts/testo.woff2",
  "./icons/icon-192.png", "./icons/icon-512.png", "./icons/icon-maskable-512.png", "./icons/apple-touch-icon.png",
];
const MODELS = new URL("./models/", self.location).pathname;

self.addEventListener("install", (e) => {
  // Tutto o niente: se un file manca l'installazione fallisce e resta attiva la versione precedente.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))));
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith("dettato-") && name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

self.addEventListener("message", (e) => { if (e.data === "activate") self.skipWaiting(); });

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith(MODELS)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(e.request.mode === "navigate" ? "./index.html" : e.request, { ignoreSearch: true });
    return hit || fetch(e.request);
  })());
});
