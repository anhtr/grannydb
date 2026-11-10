# ADR 0048 - Photo bytes are kept beside the queue, not in it

**Status:** accepted · 2026-11-10

## Context

A photo taken on a phone has to wait for a sync, possibly for days, possibly across restarts. The
field edit that points at it waits in the change queue, which is durable. The JPEG itself, about
100 KB, has to wait somewhere too - and until the sync, that somewhere is the only copy.

## Options

**In the queued change**, as another value. One store, one write, and the bytes can never be
separated from the edit that needs them. But the queue is a single IndexedDB value, loaded whole at
start-up and rewritten whole on every edit. Ten unsynced photos would put a megabyte through that
path each time a note is corrected. The operation would also stop being field-level: a change that
carries a file is the whole-file operation [ADR 0004](0004-operation-log-not-file-snapshots.md)
exists to keep out, and everything that reads the queue - the Sync screen, the backup, the commit
message - would have to step round a blob. Rejected.

**Upload at once, queue the result.** Git blobs are content-addressed and invisible until a tree
references them, so the bytes could be pushed the moment the photo is taken and only their sha
queued. The device would hold nothing. But it needs a connection at the moment of capture, and
capturing without one is the reason the queue exists. And a blob nothing references is garbage to
the server, collectable on a schedule the API does not promise - a sha queued on Monday is not
guaranteed to be there on Friday. Rejected.

**The Cache API.** A browser store made for response bodies, and the service worker already uses
it. That is the argument against: the worker's cache holds the app shell and nothing else, by a
rule that is easy to state and check, and photos in the same mechanism would blur it. It also keys
by request, which is a poor fit for bytes that have no URL yet. Rejected.

**A second IndexedDB store, keyed by photo.**

## Decision

Photo bytes live in their own IndexedDB database (`grannydb-photos`, in
[`core/store/photos.ts`](../../src/core/store/photos.ts)), one entry per photo, keyed by the
token in its path. The queue holds only the path. This is the **outbox** pattern's storage half -
the message waits durably next to the log that says to send it - and the same pointer-and-payload
split as the CSV cell and the file in the repo.

Because two stores cannot be written atomically, the writes are ordered: **bytes first, then the
pointer.** And because that order leaves bytes behind when the second write never comes, a sweep
at start-up deletes whatever neither the data nor the queue points at.

The same store is where a photo fetched from the repo will be kept, so it is an outbox and a cache
at once, and deliberately does not record which entry is which. A sync asks the repo what it has;
the sweep asks the data what it wants. Neither needs a flag that could be wrong.

## Consequences

- The queue stays small and stays field-level. An edit to a note costs what it did before photos.
- Keyed by token, not path, so renumbering a record renames its photo's path without moving bytes.
- **Two stores can disagree**, and the design has to say what happens when they do. Bytes with no
  pointer: harmless, swept. A pointer with no bytes - storage cleared, an entry evicted - cannot be
  repaired by the app, so the sync refuses to run and names the record
  ([sync engine](../04-sync-engine.md#when-the-bytes-are-not-there)).
- The sweep is the only deleter, which is what makes it safe: nothing else has to reason about
  whether an Undo might still want the bytes. It spares anything stored in the current session,
  because a photo in an unsaved form is referenced by nothing it can see. So a cancelled form's
  bytes stay until the app is next started. That is a little storage held a little longer, in
  exchange for never deleting a photo someone is in the middle of attaching.
- Unsynced photos are exposed to the browser's storage eviction exactly as the queue is. The
  request for persistent storage made on the first edit covers this store too, since it is granted
  per origin.
- The backup has to carry them. A backup that held the queue and not the photos it points at would
  restore into a sync that cannot run, so `Backup.photos` holds the bytes for pending paths.
- With IndexedDB unavailable the bytes are held in memory, `putPhoto` reports that they were not
  kept, and the control says the photo will be lost if the page closes before the next sync.
