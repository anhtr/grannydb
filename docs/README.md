# grannydb design docs

This app runs a small database out of a git repository, with no server anywhere. That constraint
forces a handful of decisions that turn out to be miniature versions of things you meet at much
larger scale: an operation log, a merge policy, snapshot isolation, a materialised view, a data
contract at the pipeline boundary.

These docs explain how it works and — more usefully — *why it is built the way it is*. Each page
names the general pattern behind the specific choice, so the thing you learn here transfers.

## Reading order

| # | Page | What it covers |
|---|------|----------------|
| 1 | [Overview](01-overview.md) | The problem, the hard constraints, and the shape of the answer |
| 2 | [Data model](02-data-model.md) | Why CSV, the three tables, schema-as-data, and how schema changes are absorbed |
| 3 | [Storage layer](03-storage-layer.md) | GitHub as a database: reads, the commit protocol, concurrency control |
| 4 | [Sync engine](04-sync-engine.md) | The operation log, replay, merge semantics, failure modes |
| 5 | [App architecture](05-app-architecture.md) | Module boundaries, extension points, routing, UI conventions |
| 6 | [Operations](06-operations.md) | Deploy pipeline, CI validation, tokens, security posture |

Decision records live in [`adr/`](adr/). Each one states what was chosen, what else was considered,
and what it costs. Start there when you want to know why something *is not* built some other way.

[`CHANGELOG.md`](CHANGELOG.md) records what changed and when.

## Concept map

If you already know these ideas from data engineering, here is where each one shows up:

| Concept | Where it lives here |
|---|---|
| Write-ahead log / event sourcing | The pending-change queue — [sync engine](04-sync-engine.md) |
| Log replay onto a new base | `syncChanges` retry loop — [sync engine](04-sync-engine.md) |
| Group commit / write-behind | Automatic sync, debounced to one commit per burst — [sync engine](04-sync-engine.md) |
| Idempotent replay | Why a cut-off sync can simply be retried — [sync engine](04-sync-engine.md) |
| CQRS (separate read and write models) | `merge.ts` produces the read model — [app architecture](05-app-architecture.md) |
| Materialised view | `data/bundle.json`, rebuilt by the pipeline — [operations](06-operations.md) |
| Snapshot isolation | All reads pinned to one commit sha — [storage layer](03-storage-layer.md) |
| Optimistic concurrency control | Fast-forward-only ref update — [storage layer](03-storage-layer.md) |
| Last-writer-wins register (CRDT) | Field-level merge in the queue — [sync engine](04-sync-engine.md) |
| Content-addressed immutable cache | Blob cache keyed by commit sha — [storage layer](03-storage-layer.md) |
| Last-known-good cache / graceful degradation | The saved snapshot an offline load falls back to — [storage layer](03-storage-layer.md) |
| Precached app shell | The service worker, so the page opens with no network — [operations](06-operations.md) |
| Data contract test | `scripts/build-data.ts` failing CI — [operations](06-operations.md) |
| Schema-on-read vs schema-on-write | CSV plus a validating pipeline — [data model](02-data-model.md) |
| Pointer and payload (claim check) | A photo's path in the CSV and the queue, its bytes in a file — [data model](02-data-model.md) |
| Immutable, uniquely named objects | Photo paths are written once; a replacement is a new path — [data model](02-data-model.md) |
| Two-way referential integrity | One photo file, exactly one row — [data model](02-data-model.md) |
| Intent vs derived effects (reconciliation) | File adds and deletes worked out at replay, never queued — [sync engine](04-sync-engine.md) |
| Ordered writes across two stores | Photo bytes stored before the pointer is queued — [sync engine](04-sync-engine.md) |
| Mark-and-sweep garbage collection | The device's photo store, swept at start-up — [sync engine](04-sync-engine.md) |
| Backpressure | At most four blob uploads at once — [storage layer](03-storage-layer.md) |
| Read-through cache | Photos fetched on a miss and kept in the device's photo store — [storage layer](03-storage-layer.md) |
| Bounded concurrency, single flight, cancellation | At most four photo downloads; one per photo however many ask; a row scrolled past leaves the queue — [storage layer](03-storage-layer.md) |
| Circuit breaker | One failed photo download pauses the rest for a minute — [storage layer](03-storage-layer.md) |
| Negative caching | A photo file the repo lacks is not asked for again at the same commit — [storage layer](03-storage-layer.md) |
| Functional core, humble shell | The photo editor's arithmetic in `core/image`, its canvas calls alone in `ui/photo/pixels.ts` — [app architecture](05-app-architecture.md) |
| Gather, not scatter | The warp loops over the output and looks each pixel up — [ADR 0049](adr/0049-the-perspective-warp-is-hand-written.md) |
| Calibration against a reference standard | Colour correction from a white and a black dot — [ADR 0051](adr/0051-colour-correction-is-a-two-point-levels-fit.md) |
| Fiducial markers | Four coded squares that let the app find the printed photo page — [ADR 0054](adr/0054-the-photo-page-markers-are-found-by-hand-written-code.md) |
| Integral image (summed-area table) | The markers' adaptive threshold, each local average in four lookups — [ADR 0054](adr/0054-the-photo-page-markers-are-found-by-hand-written-code.md) |
| Least squares, outlier rejection | Sixteen marker corners fitted at once, a disagreeing marker dropped — [ADR 0054](adr/0054-the-photo-page-markers-are-found-by-hand-written-code.md) |
| Robust estimation | Each patch reading finds the patch's even middle instead of trusting a flat-page fit — [ADR 0055](adr/0055-page-colour-correction-is-flat-field-and-a-grey-ramp.md) |
| Flat-field correction | The page's own margin as the evenly lit target — [ADR 0055](adr/0055-page-colour-correction-is-flat-field-and-a-grey-ramp.md) |
| Single source of truth (generated artefact) | The photo page PDF drawn from the layout the detector reads — [ADR 0056](adr/0056-the-photo-page-is-drawn-from-the-layout-the-app-reads.md) |
| Morphological closing | Bridging a lacy square's holes before taking its outline — [ADR 0056](adr/0056-the-photo-page-is-drawn-from-the-layout-the-app-reads.md) |
| Forward/backward schema compatibility | Unknown-column preservation — [data model](02-data-model.md) |

## Keeping these current

**Updating the docs is part of finishing a change, not a follow-up task.** The rule lives in
[`../CLAUDE.md`](../CLAUDE.md) so it survives across sessions:

> Any change to the data schema, storage or sync behaviour, module boundaries, or the deploy
> pipeline must update the relevant page here in the same change, add a `CHANGELOG.md` entry, and
> add an ADR if a real alternative was weighed and rejected.

Docs that describe an aspirational system are worse than no docs. If a page cites a file path,
field name or function that no longer exists, that is a bug.
