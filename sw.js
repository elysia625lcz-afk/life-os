"use strict";

const scope = new URL(self.registration.scope);
const shell = new URL("index.html", scope).href;
const assets = ["manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png"]
  .map(path => new URL(path, scope).href);
const sdk = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js";
const cachePrefix = "life-os-shell:" + scope.href + ":";
const cacheName = cachePrefix + "v1";

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll([shell, ...assets].map(url => new Request(url, {cache:"reload"})));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(cachePrefix) && key !== cacheName)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function serveShell(request) {
  const cache = await caches.open(cacheName);
  let response;
  try {
    response = await fetchWithTimeout(request, {cache:"no-cache"});
  } catch {
    return await cache.match(shell) || Response.error();
  }
  if (response.status >= 500) return await cache.match(shell) || response;
  // Never cache OAuth codes, deep links or redirected responses.
  if (response.ok && !response.redirected && !new URL(request.url).search &&
      response.headers.get("content-type")?.includes("text/html")) {
    try { await cache.put(shell, response.clone()); } catch {}
  }
  return response;
}

async function serveSdk(request) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(sdk);
  if (cached) return cached;
  try {
    const response = await fetchWithTimeout(request);
    if (response.ok || response.type === "opaque") {
      try { await cache.put(sdk, response.clone()); } catch {}
    }
    return response;
  } catch {
    return Response.error();
  }
}

async function fetchWithTimeout(request, options) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    return await fetch(request, {...options,signal:controller.signal});
  } finally {
    clearTimeout(timeout);
  }
}

self.addEventListener("fetch", event => {
  const {request} = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (request.mode === "navigate" && url.origin === scope.origin &&
      (url.pathname === scope.pathname || url.pathname === new URL(shell).pathname)) {
    event.respondWith(serveShell(request));
  } else if (request.destination === "script" && request.url === sdk) {
    event.respondWith(serveSdk(request));
  } else if (assets.includes(request.url)) {
    event.respondWith(caches.open(cacheName).then(async cache =>
      await cache.match(request) || fetch(request)));
  }
});
