/*
 * Service worker: makes the app *open* with no network.
 *
 * It caches the shell — the HTML document, the hashed JS/CSS, and the manifest and icons an
 * installed app launches with — and nothing else. It never touches api.github.com,
 * raw.githubusercontent.com, or data/bundle.json. Data offline is a
 * separate mechanism (`core/store/snapshotCache.ts`), and keeping the two apart is deliberate:
 * one cache that answers "does the page load" and one that answers "is there anything to show",
 * rather than two competing stories about how stale your squares are. See ADR 0027.
 *
 * Shipped as plain JS, not bundled. The two placeholders below are substituted at build time by the
 * `grannydb-service-worker` plugin in vite.config.ts, which is the only place the hashed filenames
 * are known.
 */

const VERSION = '__VERSION__'
const CACHE = `grannydb-${VERSION}`
const PRECACHE = __PRECACHE__
const SHELL = PRECACHE[0] // the based index.html, always first

// Not `cache.addAll(PRECACHE)`: that fetches through the browser's HTTP cache, and Pages serves
// index.html with max-age=600. A worker installed within ten minutes of a deploy could precache the
// *previous* build's index.html, which points at JS and CSS this deploy no longer has - and every
// later launch would then open a blank page. `cache: 'reload'` goes to the network every time and
// refreshes the HTTP cache on the way back. Nothing is put until every file has arrived intact, so
// a site caught half-deployed fails the install and the old worker stays in charge (ADR 0053).
self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE)
      const responses = await Promise.all(
        PRECACHE.map(async (path) => {
          const response = await fetch(path, { cache: 'reload' })
          if (!response.ok) throw new Error(`precache ${path}: HTTP ${response.status}`)
          return response
        }),
      )
      await Promise.all(PRECACHE.map((path, i) => cache.put(path, responses[i])))
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Asset filenames are content-hashed, so a new build shares nothing with the old cache and
      // the old one is pure dead weight.
      const names = await caches.keys()
      await Promise.all(
        names.filter((name) => name.startsWith('grannydb-') && name !== CACHE).map((name) => caches.delete(name)),
      )
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return

  const url = new URL(request.url)

  // Anything not on our own origin — the GitHub API above all — is none of this worker's business.
  // Returning without calling respondWith leaves the request completely untouched, which is what
  // keeps authenticated responses out of any cache on a shared origin (ADR 0006).
  if (url.origin !== self.location.origin) return

  // Hash routing means every route is the same document, so one cached index.html answers all of
  // them and there is no 404.html trick to get wrong (ADR 0007).
  if (request.mode === 'navigate') {
    event.respondWith(caches.match(SHELL).then((cached) => cached || fetch(request)))
    return
  }

  const path = url.pathname
  if (!PRECACHE.includes(path)) return

  // Precached entries belong to this worker's version — the JS/CSS by content-hashed name, the rest
  // by the version hash itself — so a cache hit needs no revalidation, and a miss can only mean the
  // cache was evicted.
  event.respondWith(caches.match(path).then((cached) => cached || fetch(request)))
})

// The page asks for this when you accept a waiting update, never on its own: swapping the running
// app out from under someone mid-edit is worse than being one deploy behind.
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') void self.skipWaiting()
})
