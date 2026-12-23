/*
 * Vanda Atlas service worker (hand-written, no libraries). Registered by components/Pwa.tsx.
 *  - Build files whose name holds their hash (_next/static): cache first, never asked for again.
 *  - Icons, logos and fonts under a fixed name: the saved copy at once, and the server is asked in the
 *    background, so a new picture is there from the next time.
 *  - Pages and public data (data/v1/*.json): network first, last seen copy when offline.
 *    Public data is the events, the alerts, the Atlas Live programme and its transcripts, "Right now",
 *    the news and the sources. It is always asked of the server again, and a file the server says is
 *    gone (404 or 410) is dropped from this device too, so nothing taken down is shown offline.
 *  - A saved data file has an age limit (MAX_SAVED_AGE_MS, 24 hours). A take-down leaves the file in
 *    place with one item fewer, so "gone" alone does not cover it: an offline device must not show an
 *    advisory or an event for longer than a day after it last read the file. Each data file is saved
 *    with the time (header x-va-saved). Without a connection, or when the server is in trouble (5xx),
 *    the saved copy is given only while it is younger than the limit, and the answer says that it is
 *    a saved copy (x-va-saved, x-va-saved-why: offline | server) so the page can say so to the reader.
 *    Every successful read of a data file also removes the data files that are past the limit: this
 *    is what clears the copies in the other languages. Pages have no limit: the offline page with the
 *    help numbers must always be there.
 *  - Audio, feeds, other sites and anything else: not touched, and never stored.
 * Change CACHE_VERSION to drop everything saved on people's devices.
 * v2 (23 Dec 2026): copies saved before there was a time on them are dropped.
 */
const CACHE_VERSION = "v2";
const PREFIX = "vanda-atlas-";
const ASSETS = `${PREFIX}assets-${CACHE_VERSION}`;
const PAGES = `${PREFIX}pages-${CACHE_VERSION}`;
const MAX_ASSETS = 300;
/** A saved data file is given to the reader for this long after it was read from the server, and no longer. */
const MAX_SAVED_AGE_MS = 24 * 60 * 60 * 1000;
/** On a saved data file: when it was read from the server (ISO time). */
const SAVED = "x-va-saved";
/** On an answer given from the saved copy: "offline" (no connection) or "server" (the server answered 5xx). */
const SAVED_WHY = "x-va-saved-why";
const SCOPE = new URL(self.registration.scope);
const DATA = /\/data\/v1\/.*\.json$/;
const SOUND = /\.(mp3|m4a|mp4|aac|wav|ogg|oga|opus|weba|webm|flac)$/i;

function kindOf(url, isPage) {
  if (url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname)) return null;
  const path = url.pathname;
  if (SOUND.test(path)) return null;
  if (DATA.test(path)) return "data";
  if (path.includes("/data/")) return null;
  if (path.includes("/_next/static/") || /\.(png|svg|ico|woff2)$/.test(path)) return "asset";
  return isPage ? "fresh" : null;
}

const keyOf = (url) => url.origin + url.pathname;

/** The same answer with headers added. */
function withHeaders(res, more) {
  const headers = new Headers(res.headers);
  // The body here is already unpacked: these two would describe the packed bytes the server sent.
  headers.delete("content-encoding");
  headers.delete("content-length");
  for (const [name, value] of Object.entries(more)) headers.set(name, value);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/** `isData`: the answer is a public data file, kept with the time it was read. */
async function save(cacheName, url, res, isData = false) {
  if (!res.ok || res.redirected || res.status === 206) return;
  // Sound and video are never kept, whatever address they come from.
  if (/^(audio|video)\//i.test(res.headers.get("content-type") ?? "")) return;
  try {
    const cache = await caches.open(cacheName);
    await cache.put(keyOf(url), isData ? withHeaders(res, { [SAVED]: new Date().toISOString() }) : res);
    if (cacheName === ASSETS) {
      const keys = await cache.keys();
      await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_ASSETS)).map((k) => cache.delete(k)));
    }
  } catch {
    // Storage full or blocked: the site still works online.
  }
}

/** A data file that the server says is not there any more is not kept for offline reading either. */
async function drop(url) {
  try {
    const cache = await caches.open(PAGES);
    await cache.delete(keyOf(url));
  } catch {
    // Storage blocked: there is nothing to drop.
  }
}

/** True while a saved data file may still be given: it has a time, and that time is less than the limit ago. */
function youngEnough(res) {
  const at = Date.parse(res.headers.get(SAVED) ?? "");
  // A time far in the future means the device's clock was moved: the age is not known, so it is not given.
  return Number.isFinite(at) && Math.abs(Date.now() - at) <= MAX_SAVED_AGE_MS;
}

/** The saved copy of a data file, marked as a saved copy, or null. One that is past the limit is removed. */
async function savedData(url, why) {
  try {
    const hit = await caches.match(keyOf(url), { cacheName: PAGES });
    if (!hit) return null;
    if (!youngEnough(hit)) {
      await drop(url);
      return null;
    }
    return withHeaders(hit, { [SAVED_WHY]: why });
  } catch {
    return null;
  }
}

/** Removes every saved data file that is past the limit, in every language. Pages are left alone. */
async function dropOldData() {
  try {
    const cache = await caches.open(PAGES);
    for (const key of await cache.keys()) {
      const address = typeof key === "string" ? key : key.url;
      if (!DATA.test(new URL(address).pathname)) continue;
      const hit = await caches.match(address, { cacheName: PAGES });
      if (hit && !youngEnough(hit)) await cache.delete(address);
    }
  } catch {
    // Storage blocked: there is nothing to remove.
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
  // A part of a file (sound is asked for in parts) is the browser's own business.
  if (request.method !== "GET" || request.headers.has("range")) return;
  const url = new URL(request.url);
  const isPage = request.mode === "navigate";
  const kind = kindOf(url, isPage);
  if (!kind) return;

  if (kind === "asset") {
    const hashed = url.pathname.includes("/_next/static/");
    const saved = caches.match(keyOf(url), { cacheName: ASSETS });
    event.respondWith(
      saved.then(
        (hit) =>
          hit ??
          fetch(request).then((res) => {
            event.waitUntil(save(ASSETS, url, res.clone()));
            return res;
          }),
      ),
    );
    // A fixed name can hold a new picture one day. save() keeps good answers only; offline, nothing changes.
    if (!hashed) {
      event.waitUntil(
        saved
          .then((hit) => (hit ? fetch(keyOf(url), { cache: "no-cache" }).then((res) => save(ASSETS, url, res)) : undefined))
          .catch(() => {}),
      );
    }
    return;
  }

  if (kind === "data") {
    event.respondWith(
      // Not from the browser's own store of recent answers, so that it is the server's newest.
      fetch(request, { cache: "no-cache" })
        .then(async (res) => {
          if (res.status === 404 || res.status === 410) {
            // Gone: never the saved copy.
            event.waitUntil(drop(url));
            return res;
          }
          // The server is in trouble: the saved copy, marked as one, while it is young enough.
          if (res.status >= 500) return (await savedData(url, "server")) ?? res;
          event.waitUntil(save(PAGES, url, res.clone(), true).then(() => (res.ok ? dropOldData() : undefined)));
          return res;
        })
        .catch(async () => (await savedData(url, "offline")) ?? Response.error()),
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
        if (res) await save(kind === "asset" ? ASSETS : PAGES, url, res, kind === "data");
      }),
    ),
  );
});
