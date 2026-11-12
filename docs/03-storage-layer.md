# 3. Storage layer — GitHub as a database

The repo is the database. Git supplies durability, history, and — usefully — a concurrency
primitive. This page covers how data comes out and how it goes back in.

Code: [`src/core/github/`](../src/core/github/).

## Reads

### Pinning to a commit: snapshot isolation

Loading is not "fetch three CSVs". It is:

1. `GET /repos/{owner}/{repo}/git/ref/heads/{branch}` → the head commit sha
2. fetch every file **at that sha**

Without step 1 you get a torn read: `squares.csv` from before a sync landed and `yarns.csv` from
after, producing a square referencing a yarn that does not appear to exist. Pinning gives a
consistent view of the whole dataset at one point in time — **snapshot isolation**, the same reason
a database gives a long-running query a consistent view rather than whatever each page holds when
it is touched.

It is also what makes the write path safe: the sha we read at becomes the parent we write against.
See "Writes" below.

### The cache is content-addressed

Content at a given sha is **immutable**. That makes caching trivial: key blobs on
`{owner}/{repo}/{sha}/{path}` in IndexedDB and a hit needs no revalidation at all. No ETags, no
`If-None-Match`, no staleness window. The sha *is* the version.

Only the ref lookup is uncached — one request to learn whether anything changed, then zero requests
if nothing did. This is the same idea as a content-addressed store: identity is derived from
content, so equal keys mean equal bytes, so cache invalidation is not a problem you have.

"Uncached" has to be enforced, not assumed. GitHub sends the ref with `Cache-Control: max-age=60`,
so a plain `fetch` lets the *browser's* HTTP cache answer it for a minute. Until v0.1.36 that is
what happened: the reload straight after a sync got the head from before the push, the screen
rolled back to the old data, and the next new row was numbered from it, reusing the id the push had
just taken. Since `save` records a new row and an edit identically, syncing that row would have
written it over the pushed one. The ref request now goes out with `cache: 'no-cache'` — the browser
must revalidate, and an unchanged head comes back as a 304, which GitHub does not count against the
rate limit. A mutable pointer in front of an immutable store is exactly the one thing a cache must
not be trusted with. See [ADR 0035](adr/0035-never-cache-the-branch-head.md).

The reload after a sync skips the lookup entirely: the sync already knows the commit it made, so
`readFromApi(…, at)` reads that sha directly — **read-your-writes** consistency, guaranteed by the
writer handing the reader its own version rather than by the reader asking for the newest one.

And it is useless with no signal, which is worth being precise about. The key contains a sha, and
learning the sha *is* the one request that cannot be served from the cache. So there is a second
cache, doing the opposite job:

| Cache | Keyed by | Property | Answers |
|---|---|---|---|
| Blob cache ([`read.ts`](../src/core/github/read.ts)) | commit sha | immutable, never stale, needs the network first | "have I already fetched this exact file?" |
| Snapshot cache ([`snapshotCache.ts`](../src/core/store/snapshotCache.ts)) | data location | possibly stale, always available | "what did this dataset last look like?" |

The snapshot cache holds the whole `Snapshot` — schemas and all tables — written after every
successful read and keyed by `{owner}/{repo}/{branch}/{dataDir}` so a scratch branch can never show
you `main`'s rows. See [ADR 0026](adr/0026-last-known-good-snapshot-for-offline-reads.md).

### Three read paths, and a fallback

One interface, chosen at runtime in `readSnapshot` ([`read.ts`](../src/core/github/read.ts)):

| Path | When | Notes |
|---|---|---|
| **API** | a token is saved | Pinned to a sha. The only path that works on a private repo. |
| **Bundle** | no token | `data/bundle.json` on the same origin: one request, pre-parsed. |
| **Raw** | no token, no bundle | `raw.githubusercontent.com`. Fallback, e.g. on a dev server. |
| **Cache** | all three failed | The last snapshot saved on this device. Not a read path — the store reaches for it when reading throws, and marks the result `source: 'cache'` so the staleness is visible. |

All three real paths need the network, so without the fallback a phone with no signal has nothing to
render — not even the edits already queued on it, since every screen is built from
`snapshot.schemas`. A stale base is safe to draw *because* it is only ever a base: screens show it
with the queue replayed on top, and a sync re-reads the repo fresh before it commits, so nothing
derived from a cached snapshot ever reaches GitHub.

The bundle is a **materialised view**: the build pipeline flattens the schema files, the CSVs and
`project.json` into one already-parsed JSON, so an anonymous cold visit is a single request with no
CSV parsing. Like any materialised view it is derived, rebuilt by the pipeline, and never
authoritative — the files in `data/` are.

`project.json` is read by every path alongside the CSVs, at the same pinned sha, but unlike them it
is **optional**: a 404 reads as an empty project (no start date, no target), so a branch or data
repo from before the file existed still loads, and the first edit from Settings creates it. Only a
404 is forgiven — a network error or malformed JSON still fails the read, because silently reading
"no target" would look like data loss.

Signed-in users deliberately do *not* read the bundle. It is only as fresh as the last deploy
(~1 minute behind), and you should never wait on a CI run to see an edit you just made.

### Photos: read through, four at a time

A photo is not part of a snapshot. Reading every one with the tables would make opening the app
cost forty megabytes, so a snapshot carries only the paths, and each photo is fetched when
something on screen wants it: the same contents request as a table, at the same pinned commit,
asking for the raw bytes (`readBytesAt` in [`read.ts`](../src/core/github/read.ts)). Only with a
token: without one no photo is shown, and none is fetched
([ADR 0052](adr/0052-photos-are-shown-only-with-a-token.md)).

The bytes are not put in the text cache above. They go into the device's photo store, the one an
unsynced photo already waits in ([sync engine](04-sync-engine.md#the-bytes-live-beside-the-log)),
which makes the store a **read-through cache**: ask it, and on a miss fetch, keep and answer. A
photo's path is written once, so the bytes under a path never go stale, and there is no more
invalidation to do here than for a blob keyed by sha.

What is new is volume. The Squares list draws all its rows, so "fetch what is on screen" is up to
four hundred requests in one scroll, and
[`photoLoader.ts`](../src/core/store/photoLoader.ts) shapes them:

| Rule | Pattern | Why |
|---|---|---|
| A row asks only when it is near the screen | lazy loading | `IntersectionObserver`, in [`useOnScreen.ts`](../src/ui/useOnScreen.ts) |
| At most four downloads at once; the rest queue in order | bounded concurrency | the same number as blob uploads; the request the user is waiting on is not starved |
| A row scrolled past before its turn leaves the queue | cancellation | flicking to the bottom downloads the bottom |
| Two places asking for one photo share a download | single flight | the list row and the record page |
| Any failure but a missing file pauses all downloads for a minute | circuit breaker | offline or rate limited, the next request fails the same way |
| A missing file is not asked for again at the same commit | negative cache | a broken pointer the data check already reports |

Every rule is tested in Node against a fake repo, a fake store and a fake clock
(`photoLoader.test.ts`).

## Writes

### Why not `PUT /contents/{path}`

The obvious API. It takes a path, base64 content, and the blob's `sha` for optimistic locking. It is
also one file per call, which means:

- a sync touching `squares.csv` and `yarns.csv` lands as **two commits**
- between them the repo is inconsistent — a square referencing a yarn that does not exist yet
- the history fills with paired commits that are really one edit

So we build the commit by hand instead. See
[ADR 0003](adr/0003-git-data-api-for-atomic-commits.md).

### The commit protocol

[`commitFiles`](../src/core/github/commit.ts), six steps:

```
1. GET  /git/ref/heads/{branch}       → head sha; abort if it moved since we read
2. GET  /git/commits/{baseCommit}     → its tree sha
3. POST /git/blobs   (per file written) → blob shas      [content]
4. POST /git/trees                    → new tree, layered over base_tree
5. POST /git/commits                  → commit object, parent = baseCommit
6. PATCH /git/refs/heads/{branch}     → move the branch  [compare-and-swap]
```

Steps 3–5 are pure object creation: they write nothing anyone can see. Git objects are immutable
and content-addressed, so creating them is idempotent and safe to retry. Nothing is visible until
step 6 moves the ref. **The commit is atomic because a ref update is atomic.**

`base_tree` in step 4 matters: the new tree is a layer over the old one, so every file we did not
touch carries across untouched. We only ever send the files that changed.

### Optimistic concurrency control

Step 6 sends `force: false`, making it fast-forward-only. If the branch moved since `baseCommit`,
GitHub rejects it with 422 and we raise `StaleHeadError`.

This is textbook **optimistic concurrency control**: no locks, no coordination, just a version check
at commit time — "I read version X, only apply this if you are still at X". Cheap, correct, and
right for a workload with almost no real contention. Step 1 is a courtesy check that fails fast
before uploading blobs; step 6 is the one that actually enforces it, because it is the only check
that cannot race.

What happens next is the interesting part, and it lives in the [sync engine](04-sync-engine.md): a
conflict is not an error, it is a signal to re-read and replay.

### Bytes, and files that go away

A commit used to be "write these text files". Photos made it "write these files, some of them
binary, and remove those", and the three changes that took are all in `commitFiles`.

**Bytes.** `FileWrite.content` is `string | Uint8Array` and `toBase64` handles both, so a JPEG is a
blob like any other. This part was built in from the start and needed nothing.

**Deletes.** A `FileChange` is either a write or `{ path, delete: true }`. A delete uploads nothing
in step 3; in step 4 it is a tree entry whose `sha` is `null`, which tells git "the base tree's
entry at this path is not in the new tree". Because it is an entry in the *same tree* as the
writes, clearing a square's photo cell and removing the photo's file are one commit. There is no
state of the repo in which a row points at a file that is gone, or a deleted row's photo lingers -
the same argument that ruled out `PUT /contents` for two CSVs, applied to a CSV and a file.
GitHub rejects a tree that removes a path the base does not have, so a delete is only ever sent
for a file known to be there.

**Bounded uploads.** Step 3 used to be a plain `Promise.all`, fine for two or three CSVs. A batch
of photos taken offline can be dozens of blobs, and GitHub's *secondary* rate limit is about bursts
of content-creating requests, not the hourly total. Blobs now go up at most four at a time
(`UPLOAD_CONCURRENCY`). It is a small **backpressure** rule: the limit that matters is the other
side's tolerance for a burst, not how many requests the browser could open.

### Knowing which files exist

To know that a file is "known to be there", and that a photo still needs uploading, the sync has
to ask what the repo holds. [`listFiles`](../src/core/github/tree.ts) does it in one request:

```
GET /git/trees/{commit}?recursive=1   → every path in the repo at that commit
```

Two details. It is asked for **at the pinned commit**, like every other read, so the list
describes exactly the tree the new commit will be layered over - asking for the branch instead
would reopen the gap that pinning closed. And the response carries a `truncated` flag for repos
past 100,000 entries; a truncated answer is treated as an **error**, not a shorter list, because
the caller reads "not in the list" as "not in the repo" and would upload and delete on that basis.
A partial answer that looks like a complete one is the worst kind. (The contents API can list a
folder too, but stops at 1,000 entries and does not say when it has.)

The request is only made by a sync whose replay changed which photos the tables point at. Editing
a note costs what it always did.

## Errors worth distinguishing

`GitHubError` ([`client.ts`](../src/core/github/client.ts)) exposes the status plus a few named
cases, because they need different responses:

| Case | Status | Meaning | Response |
|---|---|---|---|
| `isAuth` | 401 | token expired or revoked | ask for a new token |
| `isForbidden` | 403 | missing permission, or rate limited | show which; the client rewrites rate-limit messages with the reset time |
| `isNotFound` | 404 | wrong repo name, or token cannot see it | check settings |
| `isConflict` | 409/422 | branch moved | re-read and replay — **not** an error to show |

`NetworkError` sits alongside it for the case that is not an answer at all. `fetch` rejects with a
bare `TypeError: Failed to fetch` when the connection fails, which is indistinguishable from a bug
and useless on screen; naming it is what lets the sync screen say "you appear to be offline" and
what lets the loader know to reach for the saved snapshot. An `AbortError` is passed through
untouched — a cancelled request is deliberate, not a flat tyre.

Rate limits are a non-issue in practice: 5,000 requests/hour authenticated, and a full load is about
eight, most of which get cached forever by sha. Photos are the largest spender: one request per
photo the first time a device shows it, so about four hundred for a full scroll of the list on a
new device, once.

## What this is not

Worth being honest about the limits of "GitHub as a database":

- **No partial reads.** Every load fetches whole files. Fine at 400 rows (~50 KB); it would not be
  at 400,000.
- **No transactions across a read.** A commit is atomic, but read-modify-write is not — that gap is
  exactly what the compare-and-swap covers.
- **No indexes.** Every query is a linear scan in memory. At this scale, faster than maintaining one.
- **No server-side validation.** Anyone with push access can commit a broken CSV. CI catches it
  after the fact rather than refusing the write; see [operations](06-operations.md).
- **No reclaiming space.** A deleted or replaced photo leaves the tree and stays in the history. A
  database vacuums; a git repo, short of rewriting history, only grows. See
  [ADR 0045](adr/0045-photos-are-files-in-the-repo.md).
