/*
 * Vanda Atlas service worker (hand-written, no libraries). Registered by components/Pwa.tsx.
 *  - Hashed build files, icons and fonts: cache first.
 *  - Pages and public data (data/v1/*.json): network first, last seen copy when offline.
 *  - Audio, feeds, other sites and anything else: not touched.
 * Change CACHE_VERSION to drop everything saved on people's devices.
 */
const CACHE_VERSION = "v1";
const PREFIX = "vanda-atlas-";
const ASSETS = `${PREFIX}assets-${CACHE_VERSION}`;
const PAGES = `${PREFIX}pages-${CACHE_VERSION}`;
const MAX_ASSETS = 300;
const SCOPE = new URL(self.registration.scope);

function kindOf(url, isPage) {
  if (url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return null;
  const path = url.pathname;
  if (path.endsWith(".mp3")) return null;
  if (/\/data\/v1\/.*\.json$/.test(path)) return "fresh";
  if (path.includes("/data/")) return null;
  if (path.includes("/_next/static/") || /\.(png|svg|ico|woff2)$/.test(path)) return "asset";
  return isPage ? "fresh" : null;
}

const keyOf = (url) => url.origin + url.pathname;

async function save(cacheName, url, res) {
  if (!res.ok || res.redirected || res.status === 206) return;
  try {
    const cache = await caches.open(cacheName);
    await cache.put(keyOf(url), res);
    if (cacheName === ASSETS) {
      const keys = await cache.keys();
      await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_ASSETS)).map((k) => cache.delete(k)));
    }
  } catch {
    // Storage full or blocked: the site still works online.
  }
}

const offlinePage = () =>
  new Response(
    `<!doctype html><html lang="en-SG"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>You are offline — Vanda Atlas</title></head>
<body style="margin:0;padding:1.5rem;background:#F5F4EE;color:#26215C;font:1.125rem/1.6 system-ui,sans-serif"><main><h1>You are offline</h1>
<p>This page has not been saved on your device. Please try again when you are connected.</p>
<p><a style="color:#534AB7" href="${SCOPE.pathname}">Go to the home page</a></p>
<p>Need help now? Emergency <a style="color:#534AB7" href="tel:995">995</a> · Police <a style="color:#534AB7" href="tel:999">999</a> · Samaritans of Singapore (24 hours) <a style="color:#534AB7" href="tel:1767">1767</a></p></main></body></html>`,
    { status: 503, headers: { "content-type": "text/html; charset=utf-8" } },
  );

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((n) => n.startsWith(PREFIX) && n !== ASSETS && n !== PAGES).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  const isPage = request.mode === "navigate";
  const kind = kindOf(url, isPage);
  if (!kind) return;

  if (kind === "asset") {
    event.respondWith(
      caches.match(keyOf(url), { cacheName: ASSETS }).then(
        (hit) =>
          hit ??
          fetch(request).then((res) => {
            event.waitUntil(save(ASSETS, url, res.clone()));
            return res;
          }),
      ),
    );
    return;
  }

  event.respondWith(
    fetch(request)
      .then((res) => {
        event.waitUntil(save(PAGES, url, res.clone()));
        return res;
      })
      .catch(async () => (await caches.match(keyOf(url), { cacheName: PAGES })) ?? (isPage ? offlinePage() : Response.error())),
  );
});

/** The first visit loads before this worker is in charge, so the page tells us what it used. */
self.addEventListener("message", (event) => {
  if (event.data?.type !== "save" || !Array.isArray(event.data.urls)) return;
  event.waitUntil(
    Promise.all(
      event.data.urls.map(async (u, i) => {
        const url = new URL(u, SCOPE);
        const kind = kindOf(url, i === 0);
        if (!kind) return;
        const res = await fetch(keyOf(url)).catch(() => null);
        if (res) await save(kind === "asset" ? ASSETS : PAGES, url, res);
      }),
    ),
  );
});
