# ADR 0047 - A sync's file changes are derived at replay, not queued

**Status:** accepted · 2026-11-10

## Context

With photos as files ([ADR 0045](0045-photos-are-files-in-the-repo.md)) under names that are never
rewritten ([ADR 0046](0046-photo-paths-are-immutable.md)), a commit has to do two new things: add
the file a cell now points at, and remove the file a cell no longer points at. Replacing a photo is
both at once. Deleting a square is the second.

The queue is a log of field-level operations, replayed onto a fresh read of the repo at sync time.
Something has to decide which files each commit writes and removes, and there are two places that
decision can be made: when the edit happens, or when the commit does.

## Options

**Queue the file operations.** When a photo is replaced, enqueue "add B" and "delete A" beside the
field edit. It reads naturally and it keeps the sync simple - the queue says what to do and the
sync does it. The trouble is that a queued file operation is a prediction about a repo the device
is not looking at, made hours or days before it is acted on, and every other feature of the queue
has to be taught about it:

- *Undo a delete* withdraws the row's delete from the queue; it would have to find and withdraw the
  file delete too.
- *Collapsing* merges a row's edits into one; add-then-replace-then-remove would have to collapse
  to nothing, with its own rules.
- *Renumbering* moves a new record to another id at sync time; the queued add's path would need
  rewriting.
- *Another device got there first*: it replaced A with C. The queued "delete A" now names a file
  that is gone - which GitHub rejects - and the file that should be deleted, C, was never
  mentioned.
- *A sync killed after its commit* replays the same operations; "delete A" fails the second time.

Each is fixable. Together they are a second merge engine, for files. Rejected.

**Sweep the repo.** Never record deletes at all: at each sync, list the files and remove every one
under `images/` that no row points at. Self-healing, and very little code. It also deletes things
this device's edits had nothing to do with - a file a person committed a minute before pointing a
row at it, or one left by a mistake they would rather look at than lose - on the authority of a
phone that merely happened to sync. A tool should clean up after itself, not after everyone.
Rejected as the delete rule, though the *listing* it needs is kept.

**Derive both from the replay.**

## Decision

The queue never mentions a file. On each sync attempt, after the queue is replayed onto the fresh
read, `planImageFiles` ([`core/store/imagePlan.ts`](../../src/core/store/imagePlan.ts)) compares
the photo paths the tables pointed at before the replay with the ones they point at after, against
the list of files the repo holds at that commit:

- **add** a path pointed at afterwards that the repo does not hold
- **delete** a file that was pointed at before, is not pointed at after, and exists

The queue records the *intent* (this cell is now this path). The file operations are its *effects*,
and effects are computed from the state they will be applied to, at the last moment, every time.
It is how a declarative system works - state the desired result and let a reconciler diff it
against what is there - as opposed to an imperative script that only works from the starting point
its author had in mind.

## Consequences

- Every case in the list above is handled without a line written for it. Each is just a different
  before and after. That includes the ones nobody thought of.
- Replaying is still idempotent. A sync cut off after its commit sees before equal to after and
  does nothing, files included.
- A photo added and removed again before syncing never touches the network.
- **One more request per photo sync**: the recursive tree listing, to learn what exists. It is
  skipped when the replay did not change the set of paths, so syncs that do not involve photos pay
  nothing. A repo past 100,000 files would get a truncated listing, which is treated as an error
  rather than a shorter list - photo syncing would stop working at that size, loudly.
- **The device must still have the bytes at sync time**, however long ago the photo was taken. If
  it does not, the sync stops (`MissingPhotoError`) rather than commit a pointer to nothing. One
  lost photo blocks the whole queue until it is dealt with. Queued file operations would have had
  the same dependency; deriving them just makes the moment of truth later.
- **Only files this replay un-referenced are removed.** A file that was already unreferenced stays,
  and so does the photo of a row deleted by hand in a spreadsheet. Those fail the data check until
  a person deletes them. The app is conservative on purpose; the cost is that orphans it did not
  create are someone's chore.
- The plan is a pure function of three sets, so it is tested as one: no fake server needed to check
  what a replacement, a renumbering or a two-device race produces.
