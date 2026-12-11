"use strict";

const scope = new URL(self.registration.scope);
const cachePrefix = "myweather:" + scope.pathname + ":";
const cacheName = cachePrefix + "v5";
const assetURLs = new Set([
  "./", "./index.html", "./style.css", "./cities.js", "./solar.js", "./locations.js",
  "./climate.js", "./weather.js", "./app.js", "./install.js", "./manifest.webmanifest",
  "./horizon-dawn.webp", "./wuhan-dawn.webp",
  "./icons/app-192.png", "./icons/app-512.png", "./icons/apple-touch.png",
].map((asset) => new URL(asset, scope).href));

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) => (
    cache.addAll([...assetURLs].map((url) => new Request(url, { cache: "reload" })))
  )));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith(cachePrefix) && key !== cacheName)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== scope.origin) return;
  const key = url.origin + url.pathname;
  if (!assetURLs.has(key)) return;

  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    try {
      const response = await fetch(event.request);
      if (response.ok) {
        await cache.put(key, response.clone()).catch(() => {});
      }
      return response;
    } catch (error) {
      const saved = await cache.match(key);
      if (saved) return saved;
      throw error;
    }
  })());
});
