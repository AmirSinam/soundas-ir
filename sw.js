/// The app's own service worker, so soundAS keeps working with no network.
///
/// Flutter used to generate one. As of Flutter 3.44 that generated worker is
/// deprecated and ships as a stub whose `activate` handler calls
/// `registration.unregister()` — it deliberately removes itself, leaving no
/// offline support at all. So the app brings its own, and the build is run with
/// `--pwa-strategy=none` to stop Flutter emitting the self-erasing one.
///
/// ## Why the cache is stamped with the build
///
/// A Flutter build's file names are stable across releases: `main.dart.js` and
/// `canvaskit/*.wasm` keep their names while their contents change. So a cache
/// keyed by name alone can never tell a stale entry from a fresh one, and the
/// previous version dealt with that by revalidating every hit in the background
/// — which meant every single launch went back to the network for ~3 MB worth
/// of requests even though it already had all of it. On a slow connection those
/// background fetches are what the launch is competing with.
///
/// Instead the cache name carries the build, and `ad5abdb357d6` is replaced with
/// the commit at deploy time (see .github/workflows/deploy-web.yml). A new
/// release changes sw.js itself, so the browser installs the new worker, fills
/// a new cache and drops the old one. Within one build nothing is ever
/// revalidated: a hit is served and that is the end of it, network untouched.
///
const CACHE = 'soundas-ad5abdb357d6';

/// The graphics engine, kept apart from the app.
///
/// CanvasKit is 2.8 MB of the 3.8 MB a first visit costs, and it changes only
/// when the Flutter SDK does — never because the app was rebuilt. Holding it in
/// the build-stamped cache meant every release threw it away with everything
/// else, so a user who had already downloaded it did so again for each release:
/// the site was quick, then slow again, then quick.
///
/// Stamped with the SDK instead, so an app release leaves it alone and only a
/// Flutter upgrade replaces it.
const ENGINE_CACHE = 'soundas-engine-3.44.4';

/// Which cache a request belongs in. Everything the engine ships under one
/// folder, which is the whole of what outlives a release.
const isEngine = (url) => new URL(url).pathname.includes('/canvaskit/');

/// Caching is switched off entirely when the app is served locally.
///
/// `ad5abdb357d6` is only ever replaced at deploy time, so a local run has one
/// cache name for all time — and since nothing is revalidated within a build,
/// the browser would keep serving the first `main.dart.js` it ever saw. Every
/// rebuild would appear to change nothing, on the laptop and on the phone
/// testing over the LAN, until someone thought to clear storage by hand. So a
/// local origin gets no worker behaviour at all: requests pass straight
/// through, which is what a local run wants anyway.
const LOCAL = /^(localhost|127\.0\.0\.1|\[?::1\]?|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/
    .test(self.location.hostname);

/// Where the heavy files come from instead of this site, when there is such a
/// place: written in at deploy for soundas.ir only (tool/web_output.sh), left
/// as the placeholder everywhere else, which turns all of this off.
///
/// soundas.ir is throttled by name on Iranian networks: any download that
/// carries the name, encrypted or not, stalls after its first fifty-odd
/// kilobytes. The very same build is also published, byte for byte, at
/// amirsinam.github.io/soundas/, and that name is not slowed. So the app's
/// bundle, its engine and its assets are fetched from there — about 4 MB that
/// took minutes, or never finished, now take seconds — while the address,
/// and the page and the worker that decide what the app is, stay soundas.ir.
/// Whatever comes from there is stored under this site's own names, so the
/// rest of this file never has to know.
const MIRROR = 'https://amirsinam.github.io/soundas/';
const HAS_MIRROR = !MIRROR.startsWith('__');
const SCOPE = new URL('./', self.location).href;
const HEAVY = /^(main\.dart\.|canvaskit\/|assets\/)/;

/// The mirror's copy of [url], or null when it is not one of the heavy files.
function mirrorOf(url) {
  if (!HAS_MIRROR) return null;
  const href = new URL(url, SCOPE).href;
  if (!href.startsWith(SCOPE) || href.includes('?')) return null;
  const path = href.slice(SCOPE.length);
  return HEAVY.test(path) ? MIRROR + path : null;
}

/// A fetch that gives up if no response has started within [ms]. Only the
/// wait for the headers is bounded; a body that is coming is left to come.
async function fetchWithin(url, init, ms) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), ms);
  try {
    return await fetch(url, {...init, signal: abort.signal});
  } finally {
    clearTimeout(timer);
  }
}

/// Whether the mirror holds this very release. The two copies are published
/// one after the other and each takes its own minute to go live, so for a
/// while after a release one of them is a build behind — and a bundle from one
/// release next to a page from another does not start. The mirror's own
/// worker carries its build in its cache name, exactly as this one does.
/// A "no" is asked again after a minute; a "yes" holds for this worker's life.
let mirrorAnswer = null;
let mirrorAsked = 0;
let mirrorYes = false;
function mirrorReady() {
  if (mirrorAnswer && (mirrorYes || Date.now() - mirrorAsked < 60000)) {
    return mirrorAnswer;
  }
  mirrorAsked = Date.now();
  mirrorAnswer = fetchWithin(MIRROR + 'sw.js',
      {cache: 'no-store', mode: 'cors', credentials: 'omit'}, 6000)
    .then((res) => (res.ok ? res.text() : ''))
    .then((text) => (mirrorYes = text.includes(`'${CACHE}'`)))
    .catch(() => (mirrorYes = false));
  return mirrorAnswer;
}

/// [request] from the mirror when it is one of the heavy files and the mirror
/// is up to date, from this site otherwise — and from this site too whenever
/// the mirror does not answer.
async function fetchBest(request, init) {
  const url = typeof request === 'string' ? request : request.url;
  const far = mirrorOf(url);
  if (far && (await mirrorReady())) {
    try {
      const res = await fetchWithin(far,
          {...init, mode: 'cors', credentials: 'omit'}, 10000);
      // Rewrapped, so the page sees a response to the address it asked for.
      if (res.ok) {
        return new Response(res.body, {
          status: res.status,
          statusText: res.statusText,
          headers: res.headers,
        });
      }
    } catch (_) {
      // Unreachable or too slow to start: this site's own copy below.
    }
  }
  return fetch(request, init);
}

// Everything the app needs to boot. Fetched during install so the *second*
// launch is offline-capable in full rather than in pieces.
const SHELL = [
  './',
  './index.html',
  './flutter_bootstrap.js',
  './flutter.js',
  './manifest.json',
];
// The app bundle is deliberately not in here. The build ships two of them —
// main.dart.wasm for browsers with WasmGC, main.dart.js for the rest — and only
// one is ever used. Naming either would have the worker download a megabyte the
// browser has no use for. Whichever the page actually fetches is cached on the
// way past, which is what makes the next launch offline anyway. An update
// fetches the very files this browser used before (see carryOver).

/// One file into [cache], from the server. True when stored; false when the
/// release has no such file (a 404 — a file the previous one had and this one
/// dropped). Anything else, a dropped connection most of all, throws.
async function fetchInto(cache, url) {
  const res = await fetchBest(url, {cache: 'no-cache'});
  if (res.status === 404) return false;
  if (!res.ok) throw new Error(`${res.status} for ${url}`);
  // Read to the end before storing: put() of a body that breaks off half way
  // fails too, but only after it has started — this makes the failure ours.
  const body = await res.blob();
  await cache.put(url, new Response(body, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  }));
  return true;
}

/// Downloads, for this release, every file the browser used from the release
/// before — so an update is whole before it is allowed to take over.
///
/// Until this, a new release took over with only its shell in hand, and its
/// app bundle was fetched by the page that reopened onto it. On a good line
/// that is a second or two. On a throttled one (soundas.ir is slowed to a
/// trickle on some Iranian networks: large files crawl at a kilobyte a
/// second) it is a loading screen that never finishes — an installed app
/// that worked yesterday, broken by its own update.
///
/// Now the files are fetched here, during install, where a failure costs
/// nothing: the install fails, the old release goes on opening as before
/// from its own cache, and the browser tries the update again later. Only
/// what this browser actually used is fetched — the bundle it runs (.wasm or
/// .js, never both), the fonts and pictures it loaded — and the engine only
/// when the Flutter version moved, since it has its own cache.
async function carryOver(cache) {
  const engine = await caches.open(ENGINE_CACHE);
  const wanted = new Map(); // url -> target cache
  for (const name of await caches.keys()) {
    if (name === CACHE || name === ENGINE_CACHE || name === INBOX) continue;
    if (!name.startsWith('soundas-')) continue;
    const old = await caches.open(name);
    for (const request of await old.keys()) {
      const url = new URL(request.url);
      if (url.origin !== self.location.origin) continue;
      if (url.pathname.endsWith('/__sw-waits')) continue;
      if (url.pathname.endsWith('/version.json')) continue;
      const target = isEngine(url.href) ? engine : cache;
      if (await target.match(url.href)) continue; // the shell, a kept engine
      wanted.set(url.href, target);
    }
  }
  // A few at a time: all at once would have the bundle compete with every
  // font and picture for a line that is the problem in the first place.
  const queue = [...wanted.entries()];
  const worker = async () => {
    while (queue.length) {
      const [url, target] = queue.shift();
      await fetchInto(target, url);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
}

/// A marker each worker of this kind leaves in its own cache, so the next one
/// can tell whether the page in front of it knows to let it in.
const WAITS = './__sw-waits';

async function activeWorkerWaits() {
  for (const name of await caches.keys()) {
    if (name === CACHE || !/^soundas-(?!engine-|shared$)/.test(name)) continue;
    if (await (await caches.open(name)).match(WAITS)) return true;
  }
  return false;
}

self.addEventListener('install', (event) => {
  if (LOCAL) {
    event.waitUntil(self.skipWaiting());
    return;
  }
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // Individually, not addAll: one 404 would otherwise reject the whole
      // install and leave the app with no worker at all.
      //
      // From the network, never the browser's HTTP cache. The host lets a
      // file be reused for ten minutes, so a release installed within ten
      // minutes of a visit could otherwise store the previous release's
      // index.html under its own name — a mismatch kept until the next one.
      //
      // A file this release does not have is passed over; a download that
      // fails fails the install, and the release before stays in charge (see
      // carryOver). Without a full shell this worker would answer the next
      // launch with whatever little it had.
      try {
        await Promise.all(SHELL.map((url) => fetchInto(cache, url)));
        await carryOver(cache);
      } catch (error) {
        // Its half-filled cache would only be in the way of the next try.
        await caches.delete(CACHE);
        throw error;
      }
      await cache.put(WAITS, new Response('1'));
      // Once, on the way over from the worker before this one: that worker's
      // page has no code to let a waiting update in, so an update that waited
      // would wait until every tab was closed. Taking over at once is what
      // every release did before, risk and all; from here on it is not needed.
      if (!(await activeWorkerWaits())) await self.skipWaiting();
      //
      // Otherwise it waits; it does not take over. A page in the middle of
      // loading is controlled by the old worker, and taking over there sent
      // the rest of its requests to a cache of a different release: half the
      // app from each, which does not run, and the logo forever. The page
      // lets it in itself before it loads anything (see index.html), and it
      // also takes over on its own once every tab of the old one is closed.
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      // Locally that clears the lot, which also cleans up after a worker that
      // was installed before this rule existed. The inbox is never dropped: a
      // song shared in but not yet imported must survive a release.
      await Promise.all(
        names
            .filter((n) => n !== INBOX)
            .filter((n) => LOCAL || (n !== CACHE && n !== ENGINE_CACHE))
            .map((n) => caches.delete(n)),
      );
      await self.clients.claim();
    })(),
  );
});

/// The files a first visit downloaded before this worker was there to see
/// them, sent over by the page once the app is up (see index.html). Each one
/// not already held is stored where a request for it would have put it; the
/// fetch is answered from the browser's HTTP cache, which still has it.
self.addEventListener('message', (event) => {
  // From index.html, before it loads the app: the one safe moment to take
  // over (see install above).
  if (event.data && event.data.skipWaiting) {
    event.waitUntil(self.skipWaiting());
    return;
  }
  const urls = event.data && event.data.keep;
  if (LOCAL || !Array.isArray(urls)) return;
  event.waitUntil(
    (async () => {
      for (const url of urls) {
        try {
          if (new URL(url).origin !== self.location.origin) continue;
          const target = await caches.open(isEngine(url) ? ENGINE_CACHE : CACHE);
          if (await target.match(url)) continue;
          // The browser's own copy if it still has one; otherwise a fresh
          // download, from the mirror where there is one.
          let res = await fetch(url, {cache: 'only-if-cached', mode: 'same-origin'})
              .catch(() => null);
          if (!res || !res.ok) res = await fetchBest(url, {cache: 'no-cache'});
          if (res.ok && res.status === 200) await target.put(url, res);
        } catch (_) {
          // One file missing from the cache costs a download next time, no more.
        }
      }
    })(),
  );
});

/// Where songs shared into the app wait to be picked up. Separate from the
/// build cache so a new release, which drops the old one, cannot take a song
/// with it that the app has not imported yet.
const INBOX = 'soundas-shared';

/// "Share to soundAS" from a file manager or a chat app.
///
/// The manifest points Android's share sheet at ./share as a POST. There is no
/// server to receive that, so it lands here: the files come out of the form,
/// go into a cache under names the app can find, and the browser is sent on to
/// the app itself. The app empties the inbox on startup.
///
/// A redirect rather than a page: the share sheet is waiting for a navigation,
/// and answering with anything else leaves the user staring at a blank tab.
async function takeShare(request) {
  try {
    const form = await request.formData();
    const files = form.getAll('songs').filter((f) => f && f.name);
    if (files.length) {
      const inbox = await caches.open(INBOX);
      for (const file of files) {
        // The name is carried in the URL because a cached Response keeps its
        // headers but not the File it came from.
        const key = './shared-file/' + encodeURIComponent(file.name);
        await inbox.put(new Request(key), new Response(file));
      }
    }
  } catch (_) {
    // A malformed share is not worth failing the navigation over; the app will
    // simply find an empty inbox.
  }
  return Response.redirect('./?shared=1', 303);
}

self.addEventListener('fetch', (event) => {
  const request = event.request;

  // Before the LOCAL bypass and before the GET check: this is the one POST the
  // app ever answers, and it has to be answered wherever it is served from.
  if (request.method === 'POST' && new URL(request.url).pathname.endsWith('/share')) {
    event.respondWith(takeShare(request));
    return;
  }

  if (LOCAL) return;

  // Only our own GETs. A range request (audio seeking) must never be served
  // from a cache entry that holds the whole body, so those go straight out.
  if (request.method !== 'GET') return;
  if (new URL(request.url).origin !== self.location.origin) return;
  if (request.headers.has('range')) return;
  // The update check in Settings asks this for what the site is serving now.
  // Answered from a cache it would only ever say "you are up to date".
  if (new URL(request.url).pathname.endsWith('/version.json')) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);

      // A navigation is answered from the cached shell when we have it. This is
      // what makes a repeat launch open at once instead of waiting on the
      // network for index.html first — and it is the same path that makes the
      // installed app work offline.
      if (request.mode === 'navigate') {
        const shell =
          (await cache.match('./index.html')) || (await cache.match('./'));
        if (shell) return shell;
        try {
          return await fetch(request);
        } catch (_) {
          return Response.error();
        }
      }

      // The engine keeps its own cache so a release does not evict it.
      const target = isEngine(request.url)
        ? await caches.open(ENGINE_CACHE)
        : cache;

      const hit = await target.match(request);
      if (hit) return hit;

      // Asked of the server, not taken from the browser's HTTP cache: what is
      // fetched here is kept for the whole release, and a copy left over
      // from the previous one (the host allows ten minutes of reuse) would be
      // kept beside this release's other files — a set that does not start.
      // An unchanged file costs a 304, not a download.
      const res = await fetchBest(request, {cache: 'no-cache'});
      if (res.ok && res.status === 200) {
        target.put(request, res.clone()).catch(() => {});
      }
      return res;
    })(),
  );
});
