"use strict";

const scope = new URL(self.registration.scope);
const shell = new URL("index.html", scope).href;
const assets = [
  "manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png",
  "icon-maskable-512.png", "favicon-32.png", "favicon-16.png"
]
  .map(path => new URL(path, scope).href);
const sdk = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js";
const cachePrefix = "life-os-shell:" + scope.href + ":";
const cacheName = cachePrefix + "v3";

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

self.addEventListener("push", event => {
  let payload;
  try { payload = event.data?.json(); } catch {}
  const today = new Date().toISOString().slice(0, 10);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(payload?.day) ? payload.day : today;
  const body = typeof payload?.body === "string" ? Array.from(payload.body).slice(0, 120).join("") : "打开 Life OS 查看";
  event.waitUntil(self.registration.showNotification("今日早报", {
    body, tag: "daily-brief-" + day, icon: new URL("icon-192.png", scope).href, data: {day},
  }));
});

self.addEventListener("notificationclick", event => {
  const day = event.notification.data?.day;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
  event.notification.close();
  event.waitUntil((async () => {
    const target = new URL("?brief=" + day, scope);
    const windows = await self.clients.matchAll({type:"window",includeUncontrolled:true});
    const active = windows.find(client => {
      const url = new URL(client.url);
      return url.origin === scope.origin && [scope.pathname, new URL(shell).pathname].includes(url.pathname);
    });
    if (active) {
      try {
        await active.focus();
        active.postMessage({type:"open-daily-brief",day});
        return;
      } catch {}
    }
    await self.clients.openWindow(target.href);
  })());
});
