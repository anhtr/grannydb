# ADR 0046 - A photo's path is written once

**Status:** accepted · 2026-11-10

## Context

A photo is a file in the repo and a cell that points at it
([ADR 0045](0045-photos-are-files-in-the-repo.md)). The file needs a name, and the choice of name
decides how a *replacement* behaves - which matters more than it sounds, because everything
downstream of an edit (the queue, the merge, the commit message, every cache) was built to carry
changes to cells and knows nothing about bytes.

## Options

**One fixed path per row**: `images/squares/S012.jpg`, overwritten when the photo is replaced. The
obvious name, and the folder could not be tidier. But look at what a replacement is under this
scheme: the cell reads `…/S012.jpg` before and `…/S012.jpg` after. *Nothing in the data changed.*
So:

- the queue has nothing to record, and would need a new kind of operation whose payload is bytes -
  the whole-file operation that [ADR 0004](0004-operation-log-not-file-snapshots.md) rules out;
- two devices replacing the same photo conflict in a place no merge rule looks;
- a device that has the old bytes cached under that path has no way to know they are stale, short
  of comparing blob shas on every view;
- a new record renumbered at sync time needs its file *renamed*, which in git is a delete and an
  add of bytes the device may no longer hold.

Rejected. A mutable path makes the file the unit of change, and nothing here can carry a file.

**A name derived from the content**: `images/squares/3fa9c2….jpg`, a hash of the bytes. Immutable
by construction, and the textbook answer. Two things spoil it here. Hashing in a browser means
`crypto.subtle`, which does not exist on a plain-http origin - and a phone pointed at the dev
server over the LAN is exactly that. And the benefit a content hash usually buys, that the same
content uploaded twice meets at one name, does not arise: a canvas encodes the same picture to
different bytes on different devices. What it would do is let two rows legitimately share one file,
which is the one thing the one-file-one-row rule forbids. Rejected.

**A random token in the name**, with the row id beside it for the reader.

## Decision

`{dataDir}/images/{table}/{rowId}-{token}.jpg`. The token is twelve hex characters from
`crypto.getRandomValues` (`newImageToken` in
[`core/image/paths.ts`](../../src/core/image/paths.ts)). Every pick makes a new token, including a
replacement. A path, once committed, is never written again.

So replacing a photo changes the cell from one path to another, and that is all it is. It is the
idea behind a hashed asset filename and behind an append-only store generally: **never update in
place; write a new version under a new name and move the pointer.** Changing a pointer is small,
atomic and easy to merge. Changing the thing pointed at is none of those.

## Consequences

- A photo edit is an ordinary field-level operation. It collapses with other edits to the row,
  merges last-writer-wins, is undone by withdrawing it, appears in the commit message, and needed
  no new queue format.
- A cached copy is never stale. The device's photo store needs no versioning or revalidation: the
  name it filed the bytes under will never mean different bytes.
- Renumbering stays cheap. The id part of the path is rewritten with the record; the token is
  kept, and the token is what the device keys the bytes by, so nothing moves.
- **Old files do not overwrite themselves**, so something has to remove them. That is the price of
  immutability everywhere it is used, and here it is paid by deriving a delete whenever a replay
  un-references a file ([ADR 0047](0047-file-changes-are-derived-at-replay.md)).
- Two devices replacing the same photo each upload their own file; the later sync wins the cell and
  deletes the earlier file in the same commit. The earlier photo is lost from the tree with no
  warning - the same known gap as any same-field conflict.
- The row id in the name is decoration and can go stale: change an id by hand in a spreadsheet and
  the file keeps its old prefix. Nothing breaks, because nothing parses the name to find the row,
  and the data check does not care what a file is called, only that one row points at it.
- Twelve hex characters is 48 bits. The token only has to be unique among the photos one row has
  ever had, so a collision is not a practical concern; if one happened, the second upload would
  write the path a second time, which is the thing this ADR says never happens.
