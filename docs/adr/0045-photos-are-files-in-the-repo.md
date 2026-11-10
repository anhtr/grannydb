# ADR 0045 - Photos are files in the repo

**Status:** accepted · 2026-11-10

## Context

Each square should be able to carry one photo. Everything else about a square is a few dozen bytes
of text in a CSV; a photo is a hundred thousand bytes of JPEG, and it has to live somewhere that a
phone can write to, another device can read from, and nothing has to be run to keep alive.

The project's whole premise is that one git repository is the database. The question is whether
that premise survives the first piece of data that is not text.

## Options

**An image host** (an object store, an image CDN, a photo service). This is where images belong in
a system with a server. Here it means a second account, a second credential in `localStorage` on a
shared origin, a second host in the content security policy, and a second thing whose availability
the data depends on. It also splits the commit: the row lands in git and the photo lands somewhere
else, at a different moment, with nothing making the two succeed or fail together. A backup stops
being "clone the repo". Rejected - it solves a scale problem this project does not have by giving
up the property it is built on.

**Git LFS.** Built for exactly this: the repo holds a small pointer and the bytes go to separate
storage. But LFS objects are uploaded through their own batch protocol on the git host, spoken by
git clients, not through `api.github.com`, which is the only place this page is allowed to talk to.
LFS storage and bandwidth are also metered against their own quota. And the pointer-and-payload
split LFS provides is one this design gets anyway, with a CSV cell as the pointer. Rejected.

**The bytes in the CSV cell**, base64. One file, one commit, no new machinery at all. It also puts
130,000 characters in a cell of a file whose reason for being CSV is that a person can open it in a
spreadsheet, makes every load of `squares.csv` a load of every photo, and turns a one-line diff
into a wall. Rejected.

**A separate branch or repo for photos.** Keeps the data branch small. A commit is atomic within
one branch of one repo and no further, so the pointer and the file could no longer land together -
the same objection as the image host, with the same vendor. Rejected.

**On the device only.** No storage question at all. And no photo on any other device, or on this
one after its storage is cleared. Rejected.

**Ordinary files in the data folder**, committed with the Git Data API like the CSVs.

## Decision

A photo is a JPEG at `{dataDir}/images/{table}/{rowId}-{token}.jpg`, written in the same commit as
the CSV cell that points at it. The app makes every photo square and searches for the largest
encoding under 100 KB (`IMAGE_TARGET_BYTES`), so a photo is a known, fixed cost rather than
whatever the camera produced.

The fixed size is what makes this option viable rather than merely simple. A budget in bytes turns
"how big will the repo get" into arithmetic.

## Consequences

- One repo is still the whole database. Cloning it is still a complete backup, and a row and its
  photo are still one commit, which is what lets "the pointer and the file agree" be an invariant
  of the history rather than a hope.
- **The repo grows, and only grows.** 400 squares is about 40 MB. Git keeps every blob that was
  ever committed, so a replaced photo costs its size again and a deleted one frees nothing in a
  clone. Nothing in the project had unbounded growth before this. At this scale it is far inside
  what GitHub is comfortable with; at ten times the size, or with video, this decision would need
  revisiting, and the way out would be history rewriting.
- **The photos are as public as the repo, permanently.** Removing a photo removes it from the
  current tree, not from history. The mitigations are that the app re-encodes through a canvas, so
  no EXIF or GPS data is ever committed, and that the data check refuses a file over 150 KB so a
  camera original cannot be added by hand. Neither helps with what is visible in the picture.
- Every clone and every CI checkout now carries the photos. The deploy does not publish them - the
  build copies no `images/` folder into the site - so the Pages artefact is unaffected.
- A second kind of thing has to be kept consistent with the tables. That is the one-file-one-row
  rule in `validateImages`, and the reason the data check now reads the disk as well as the CSVs.
- The sizes are a policy, not a limit of the storage: 100 KB at up to 1024 px is enough to
  recognise a square and its colours, and not enough to print. That trade was chosen with the
  storage, and loosening it changes the arithmetic above.
