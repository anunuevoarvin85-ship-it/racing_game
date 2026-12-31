// Increment this name whenever the offline app shell changes.
const CACHE_NAME = "coastline-run-v3";

// Pre-cache every local file required to launch the game without a network.
const APP_ASSETS = [
  "index.html",
  "style.css",
  "game.js",
  "manifest.webmanifest",
  "icon-192.png",
  "icon-512.png",
  "icon.svg",
  "vendor/three.module.js",
  "vendor/THREE-LICENSE.txt",
].map((path) => new URL(path, self.registration.scope).href);
const INDEX_URL = new URL("index.html", self.registration.scope).href;

// Download the app shell before activation so an incomplete install cannot go offline.
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_ASSETS))
      .then(() => self.skipWaiting())
      .catch(async (error) => {
        console.error("Unable to cache the offline app shell.", error);
        const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        clients.forEach((client) => client.postMessage({
          type: "offline-cache-error",
          message: error instanceof Error ? error.message : String(error),
        }));
        throw error;
      }),
  );
});

// Remove obsolete game caches and immediately control open app pages.
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith("coastline-run-") && key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      ))
      .then(() => self.clients.claim()),
  );
});

// Prefer the latest page online, but serve its cached copy when the network is unavailable.
self.addEventListener("fetch", (event) => {
  const request = event.request;
  const requestUrl = new URL(request.url);
  if (request.method !== "GET" || requestUrl.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(INDEX_URL, copy)));
          }
          return response;
        })
        .catch(() => caches.match(INDEX_URL)),
    );
    return;
  }

  // Serve cached local assets first, filling the cache on a successful network fetch.
  event.respondWith(
    caches.match(request).then((cached) => cached || fetch(request).then((response) => {
      if (response.ok && response.type === "basic") {
        const copy = response.clone();
        event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)));
      }
      return response;
    })),
  );
});
