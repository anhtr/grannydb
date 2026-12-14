# ADR 0053 - Precache past the HTTP cache

**Status:** accepted · 2026-12-14

## Context

After some deploys the installed app on a phone opened to a blank page, and stayed blank until its
site data was cleared. The error boundaries ([ADR 0044](0044-error-boundaries-around-the-screen-and-the-app.md))
could not help: the page never got as far as running React.

The service worker ([ADR 0027](0027-hand-written-service-worker-and-install.md)) precaches the
shell on install with `cache.addAll(PRECACHE)`. `addAll` fetches like any page does, through the
browser's HTTP cache, and GitHub Pages serves every file with `Cache-Control: max-age=600`. The
browser fetches `sw.js` itself past that cache, so it does learn about a deploy straight away. But
the files the new worker then asks for can be answered from the HTTP cache. For up to ten minutes
after a deploy, that means the *previous* build's `index.html`. The new worker stores that page
under its own version, the hashed JS and CSS it names are gone from the new deploy, and the worker
answers every launch with it, offline or not. Accepting the update swaps in a worker whose shell
cannot start.

It is the same mistake as the stale branch head
([ADR 0035](0035-never-cache-the-branch-head.md)): a `fetch` that had to mean "what is there now"
was allowed to mean "what was there a few minutes ago".

## Options

**A cache-busting query string** (`index.html?v=<version>`). It does get past the HTTP cache. But
the URL is the cache key, so every stored entry would then be named with a query string the page
never requests. The fetch handler would have to strip or map query strings to find them, and the
"is this path precached?" check would have to learn the same mapping. That is a second naming
scheme to keep in step with the first, for a problem one fetch option solves. Rejected.

**Check the HTML after install**, e.g. parse the cached `index.html` and confirm the assets it
names are in `PRECACHE`. This catches the bad page, but only after it has been fetched. It detects
the stale copy rather than preventing it, and it puts an HTML parser in the worker. Rejected.

**Fetch each file with `cache: 'reload'`, check it, then store.**

## Decision

The install handler fetches every path in `PRECACHE` with `fetch(path, { cache: 'reload' })`
([`src/sw/sw.js`](../../src/sw/sw.js)). `reload` always goes to the network and updates the HTTP
cache with the answer. Any response that is not `ok` throws. Only when every file has arrived are
they `put` into the cache, under the same paths as before.

A thrown install is the point, not a side effect. If a deploy is caught halfway, with the new
`sw.js` live and one of its assets not yet served, the new worker fails to install and the old one
stays in charge, with a shell that still works. The browser tries again at its next update check.

## Consequences

- A worker can only install with the build it was built for, so accepting an update no longer
  leaves a blank page.
- Every install downloads the whole shell from the network, about half a megabyte, even when the
  HTTP cache held it. This happens once per deploy per device, so it is a small price.
- During a half-finished deploy, the update simply does not appear until the deploy is complete.
- A phone already holding a bad shell is not repaired by this release on the spot. Its blank page
  runs none of the app's code, so it cannot show the Reload bar. The browser still checks `sw.js`
  on each launch, though, so the new worker installs (correctly, now) and waits. It takes over once
  every window of the app has been closed, and the next launch opens normally. Clearing the site's
  data also works.
