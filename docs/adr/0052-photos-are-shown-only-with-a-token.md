# ADR 0052 - Photos are shown only with a token, fetched through the API

**Status:** accepted · 2026-11-12

## Context

A photo is a file in the repo ([ADR 0045](0045-photos-are-files-in-the-repo.md)), and the device
that took it holds the bytes. Every other device has to fetch them before it can show them. Two
kinds of reader want them: someone signed in with a token, on a phone that did not take the
photo; and an anonymous visitor to the public site
([ADR 0006](0006-public-data-and-anonymous-reads.md)), who reads the build-time bundle and no
GitHub API at all.

The issue that proposed photos expected anonymous visitors to see them, from a plain URL that
spends no rate limit. The owner decided otherwise: **no photos without a token**; the colour glyph,
which already stands in for a square with no photo, stands in for every photo there.

What is left to decide is how a signed-in device gets the bytes, and what "without a token"
covers.

## Options

**An `<img>` pointed at `raw.githubusercontent.com`.** The simplest possible display: the browser
fetches, caches and decodes, with no code. It reads the branch, not the commit the data was read
at, so a photo can be newer or older than the row on screen. It needs the CSP's `img-src` to name
a GitHub host, which it deliberately does not ([operations](../06-operations.md#security-posture)).
It cannot send a token, so it stops working the day the repo goes private. And it is what an
anonymous visitor would use, which the owner ruled out. Rejected.

**Copy the photos into the Pages build**, beside the bundle, so they are same-origin files. Works
for anonymous visitors and costs no API at all. It also makes every deploy carry every photo -
forty megabytes and growing - and makes a new photo invisible until the next deploy has finished.
Rejected with the anonymous case.

**The contents API with its default JSON answer**, where the file arrives base64-encoded inside a
JSON object: a third larger on the wire, and a decode step, for nothing the raw answer lacks.

**The contents API asking for the raw bytes** (`Accept: application/vnd.github.raw`), at the
commit the data was read at, with the token - the same request the tables are read with
([storage layer](../03-storage-layer.md#reads)).

**And, once held: show it to anyone using the device**, signed in or not. It would cost no request.

## Decision

The raw contents API, at the snapshot's commit, with the token
([`readBytesAt`](../../src/core/github/read.ts)). The bytes go into the device's photo store - the
same one an unsynced photo waits in - and are shown through an object URL. That store is the cache:
a photo is downloaded once per device, and after that it is read locally, on every later visit and
offline ([`photoLoader.ts`](../../src/core/store/photoLoader.ts)).

**Without a token, no photo, not even one the device holds.** Showing held bytes would be free, but
it would make what a signed-out visitor sees depend on what the device happened to download before.
"A token means photos, no token means glyphs" is a rule a person can predict, and the one the owner
asked for.

A list of four hundred squares needs more than "fetch on demand", and the loader adds it: rows
fetch only when they come near the screen; at most four downloads run at once and the rest queue; a
row scrolled past before its turn leaves the queue; two places asking for one photo share a download;
a failure pauses all downloads for a minute; and a file the repo does not have is not asked for
again at the same commit.

## Consequences

- **The public site shows no photos.** An anonymous visitor sees glyphs, as before photos existed.
  The photos are still public - anyone can browse the repo's `images/` folder on GitHub
  ([operations](../06-operations.md#security-posture)) - they are just not shown by this app.
- **The first view of each photo on a device costs one API request.** Scrolling the whole list on
  a new device is about four hundred requests, once, against an hourly allowance of five thousand.
  After that, none. A sync does not reload photos already on screen: the path is written once
  ([ADR 0046](0046-photo-paths-are-immutable.md)), so a held photo is never out of date.
- **The device keeps what it has downloaded**, up to about forty megabytes for every square, in
  IndexedDB. The start-up sweep removes photos nothing points at any more, so the store tracks the
  data, not the history. Signing out hides the photos at once and does not delete them.
- **The read works the day the repo goes private**, since it already sends the token.
- **Photos are not in the service worker's cache.** It passes cross-origin requests straight
  through, so no authenticated response is cached on this shared origin; the photo store is the
  cache instead, and it is this app's own database.
- **A paused download is not retried by itself.** A row that failed shows its glyph until it is
  scrolled away and back, or the page is opened again. A minute's pause is short enough that
  this has not been worth a timer.
