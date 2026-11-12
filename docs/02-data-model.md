# 2. Data model

## Why CSV

The requirement was that the data stay readable and editable by a human, in the repo. That rules
out SQLite (binary, unreviewable diffs) and pushes toward a text format. Among text formats:

| Format | Renders on github.com | Diff quality | Multi-value fields | Hand-editing |
|---|---|---|---|---|
| **CSV** | as a sortable table | excellent, one row per line | awkward | spreadsheet or text editor |
| JSON | as raw text | noisy: braces, indentation | native | fiddly, easy to break |
| YAML | as raw text | good | native | whitespace-sensitive |
| One file per square | n/a | perfect isolation | native | 400 files to browse |

CSV wins on the two things that matter most here: GitHub renders it as a *table*, and a one-square
edit is a one-line diff. The cost is multi-valued fields, handled below. See
[ADR 0001](adr/0001-csv-as-the-storage-format.md).

### The rules that make CSV safe

CSV has no standard, and a sloppy writer will destroy data or produce 400-line diffs. Three rules,
all enforced in [`src/core/csv/`](../src/core/csv/) and covered by tests:

1. **Parse with a real parser, and pin the delimiter.** `split(',')` corrupts any notes field
   containing a comma, a quote, or a newline, so we use PapaParse. Its delimiter auto-detection is
   explicitly disabled: it guesses from character frequency, and `extra_yarns` is a
   semicolon-delimited list, so a file with enough multi-colour squares looks more
   semicolon-delimited than comma-delimited and gets parsed completely wrong. Auto-detection also
   fails outright on a single-column file. Both cases are pinned by tests.
2. **Deterministic minimal quoting.** Quote only values containing `,`, `"`, a newline, or leading
   or trailing whitespace — always the same way. An inconsistent writer turns every save into a
   whole-file diff.
3. **Stable ordering.** Rows sorted by id, columns in file order, LF endings, exactly one trailing
   newline. A new square lands in a predictable place instead of at the bottom.

### Round-trip safety

This is the property that makes hand-editing genuinely safe, and it is worth stating precisely:

> The writer preserves columns and rows it does not understand.

`parseCsv` keeps the header exactly as it appeared. `serializeCsv` writes those columns back in
that order. If you add a `hook_size` column in a spreadsheet and commit it, then edit an unrelated
square in the app, `hook_size` survives untouched — the app has never heard of it and does not need
to.

This is the same problem Avro and Protobuf solve with reader/writer schemas and field numbers:
**forward and backward compatibility**, so an old reader tolerates new fields and a new reader
tolerates old data. Here it falls out of "keep the header, never drop a column".

The test that pins it is `preserves a column the app knows nothing about` in
[`src/core/__tests__/csv.test.ts`](../src/core/__tests__/csv.test.ts).

## The tables

Four, in [`data/`](../data/). Small enough that the app loads all of them and works in memory.
`sources` is `hideFromNav`: it exists to be pointed at by `designs.source`, not browsed on its own —
see [ADR 0012](adr/0012-hidden-tables-for-lookup-only-data.md).

### `squares.csv`

| Column | Type | Notes |
|---|---|---|
| `id` | id | `S001`… Assigned, never reused |
| `status` | enum | `planned` / `in progress` / `done` / `blocked` |
| `planned_date` | date | When it reached `planned` |
| `started_date` | date | When it reached `in progress` |
| `done_date` | date | When it was crocheted. Pace and the Progress charts count from this |
| `blocked_date` | date | When it was blocked |
| `design_id` | ref → designs | |
| `customization` | textarea | How you deviated from the pattern |
| `main_yarn` | ref → yarns | |
| `extra_yarns` | reflist → yarns | `;`-separated, order preserved: the order the colours were worked in. The form lists them in that order, with ▲▼ to change it |
| `position` | text | Free text for now — the layout is undecided |
| `notes` | textarea | |
| `construction_type` | enum, inherited | `solid` / `holey`. Blank means "use the design's" — see [ADR 0016](adr/0016-field-level-inherited-values.md) |
| `photo` | image | A repo path to the square's photo, or blank. Added with the first sync after v0.1.65 - see [photos](#photos-a-cell-that-points-at-a-file) |

The target the Progress screen counts toward is not on this table — it lives in `project.json`
(below).

`blocked` is a `status` value, not a separate field: it is the stage *after* `done` (crocheted, then
also blocked), so a blocked square is still counted as finished toward the goal. It used to be an
independent boolean that could combine with any status; that let a square be `planned` and `blocked`
at once, which never meant anything. Folding it into `status` also removed `frogged` — a status for a
square that was pulled back out, which turned out to never get used since a frogged square is simply
deleted rather than tracked as a state.

**A date per status.** Each status has its own date column, recording when the square *reached* that
stage, so the time from crocheting to blocking can be measured — the reason for the split. The rules,
declared in the schema's `statusDates` block and enforced by `validateDataset`:

- the square's **current** status must have its date (so every square has at least one date);
  earlier statuses' dates are optional — a square can go straight from nothing to done;
- no status *after* the current one has a date;
- the dates present run in workflow order, `planned ≤ started ≤ done ≤ blocked` (the same day is fine).

The form keeps to them as you edit: picking a status fills that status's date with today if it is
blank (blocked also fills a blank done date, since nothing is blocked without being done), and moving
a status backwards clears the later dates. These replaced a single `date` column on 18 October 2026;
the backfilled dates came from git history — see
[ADR 0031](adr/0031-a-date-per-status-backfilled-from-git-history.md) for how, and what they can and
can't be trusted for.

### `yarns.csv`

| Column | Type | Notes |
|---|---|---|
| `id` | id | `Y01`… |
| `display_name` | text | Your own nickname. `titleField` — this is what "colour" means everywhere else in the app |
| `name` | text | Colourway, usually the manufacturer's name for the shade |
| `product_line` | text | The manufacturer's yarn line (e.g. "Scheepjes Chunky Monkey") rather than the manufacturer alone — that is the level yarn is actually bought and matched at |
| `product_id` | text | Manufacturer's shade or product code, kept separate so it can drive a reorder link later without overloading a free-text field |
| `hex` | colorlist | Drives every colour swatch in the app, which is what makes a list of 400 squares scannable on a phone. Usually one hex value; more than one (`;`-joined) is a variegated colourway |
| `pattern` | enum | `solid` / `print` / `speckled`, optional. How `hex`'s colours are drawn — blank means "solid" for one colour or "print" (stripes) for more than one. See [ADR 0024](adr/0024-speckled-yarn-pattern.md) |
| `skeins` | number | Whole skeins on hand. A `stepper` field (see Field types): − and + on the yarn's page and in the form |
| `partial_skein` | bool | At least one skein on hand has been started |
| `is_too_low` | bool | Too little left to count on as main for another pair of squares. Shown as `∅` after the skein count (and after `◖`) on the Yarns list. Does not affect whether a yarn is "active" — a low yarn is still in stash |
| `notes` | textarea | |

`display_name` is `titleField`; `name` is not. When `display_name` is blank — the common case right
after a bulk colour import, before anything has been hand-named — the app shows
`titleFallback: "{product_id} ({name})"` instead of falling back to the bare id. See
[ADR 0013](adr/0013-title-fallback-template.md).

A yarn's "active" status, and its counts of squares using it as main colour vs. an extra colour, are
**not columns** — see "Derived properties" below.

### `designs.csv`

`id`, `name`, `source` (ref → sources), `construction_type` (enum: `solid` / `holey` — the value a
square inherits unless it sets its own, see [ADR 0016](adr/0016-field-level-inherited-values.md)),
`notes`.

`source` used to be free text, retyped for every design that shared a book or website. It is now a
`ref` with `quickCreate`, the same pattern `squares.design_id` uses
([ADR 0010](adr/0010-quick-create-instead-of-folding-designs.md)): picking an existing source is a
search-and-select, and typing a new one opens a full inline form for `type`/`url`/`note` too, not just
the name (see [ADR 0018](adr/0018-full-inline-quick-create.md)) — though opening the source itself
still works for anything left blank there (tap the chip; `sources` has no nav tab of its own, see
below). The old `source_url` field is gone — a source's URL now lives on the source, once, instead of
being retyped per design that cites it.

### `sources.csv`

| Column | Type | Notes |
|---|---|---|
| `id` | id | `SRC01`… |
| `name` | text | |
| `type` | enum | `book` / `website` |
| `url` | url | |
| `note` | textarea | |


### `project.json`

Facts about the project as a whole rather than about any one row:

```json
{
  "start_date": "2026-07-03",
  "target_squares": 400,
  "target_date": "2027-06-30"
}
```

| Key | Type | Notes |
|---|---|---|
| `start_date` | `YYYY-MM-DD` | Where the Progress screen's pace and Over time charts begin, so empty weeks after it count and weeks before it don't (if a square is dated earlier, they begin there instead) |
| `target_squares` | whole number | The "X / 400" on Progress, and the length of the status bar |
| `target_date` | `YYYY-MM-DD` | When the last square should be finished. With `target_squares` set too, Progress shows the pace that takes: the squares left, spread over the days left. Must not be before `start_date` |
| `time_zone` | IANA name, e.g. `America/Chicago` | Which zone decides what day it is: a new square's default date, and where today begins on Progress. Unset means each device's own zone |

JSON rather than a one-row CSV because there is exactly one of it: a table with a header row, an id
column and a single record would be a table in shape only. It is still data in every way that
matters — read at the same pinned sha as the CSVs, edited through the change queue, validated by the
build, and committed by sync — and, like the CSV writer, the app keeps keys it does not know, so one
added by hand survives an edit from Settings. Every key is optional; a missing one reads as unset.
See [ADR 0028](adr/0028-project-settings-as-a-synced-json-document.md), which replaced the
device-local values of [ADR 0017](adr/0017-device-local-goal-override.md).

## Three modelling decisions worth explaining

### Extra colours in one cell, not a join table

`extra_yarns` holds `Y03;Y11;Y07` in a single cell. A normaliser's instinct is a `square_yarns`
join table with a `sequence` column, and that would be the right call if we needed per-colour
metadata ("this colour, rounds 4–6").

We do not, yet. What the single cell buys:

- one file open to see everything about a square
- an editable cell in a spreadsheet instead of rows in a second file to keep in step
- no orphan rows to clean up when a square is deleted
- order is still preserved, because a delimited list is ordered

What it costs: no per-colour attributes, and "which squares use Sage?" is a substring-ish scan
rather than a join. At 400 rows that is free.

The migration path is real, not hypothetical: `reflist` is a *field type*, so moving to a join table
means adding a `jointable` type to the schema layer and the field registry. Nothing else in the app
knows how extra colours are stored.

### Derived counts and flags, not columns

The Yarns list shows each yarn's "active" status and its counts of squares using it as main colour
vs. an extra colour; the Designs list shows each design's squares count. None of these are CSV
columns. Each is a property of the relationship between a `yarns`/`designs` row and every `squares`
row — a join, computed at read time by [`core/schema/relations.ts`](../src/core/schema/relations.ts)
— rather than a value stored on the row itself.

The same reasoning as derived filters ([ADR 0015](adr/0015-derived-filters-instead-of-a-materialised-column.md)):
a stored `active` or `square_count` column would go stale the moment a square's `main_yarn`,
`extra_yarns` or `design_id` changed, and nothing in the sync engine's field-level merge cascades an
edit on one table into a computed column on another. Scanning `squares` at read time instead means
there is only ever one copy of the fact.

`stashStats` reads the same two tables the other way round, for the Progress screen's Stash card:
the total of `skeins`, and the yarns that are flagged `is_too_low`, that no square uses, or that have
no `hex`. Nothing is stored for it either.

`isYarnActive` treats "active" as *either* signal, not their conjunction: a yarn is active if any
skein (partial or not) is still in stash, **or** at least one square already cites it — so a
used-up colour still explains an old square's yarn, and a freshly bought colour with no square yet
still shows up as something to plan with. Both counts and the active flag are sortable/filterable in
the Yarns and Designs lists via `RecordList`'s `extraSortOptions`/`extraFilters`, not the schema's
`"sortable"`/`"filter"` flags — see [ADR 0022](adr/0022-computed-counts-and-a-recordlist-escape-hatch.md).

### Ids are permanent and never reused

`nextId` scans every existing id and takes max + 1, rather than counting rows. Delete `S003` and the
next square is `S006`, not `S003`. Ids appear in notes, in commit history, and eventually on
physical sticky notes; reuse would silently repoint old references at a different square.

`nextId` runs on the device, against whatever the device last read, so it cannot by itself promise
an id is free in the repo: two devices offline at once, or one reading a stale copy, can both hand
out `S120`. The sync closes that gap. A new record's queued change carries `create: true`, and the
sync checks it against the fresh read before committing: if the repo already holds the id, the
record takes the next free one and every queued reference to it follows. The id is final the moment
it is pushed, never before. See [sync engine](04-sync-engine.md#syncing) and
[ADR 0036](adr/0036-renumber-a-clashing-new-record-at-sync-time.md).

## The schema is data

The single most important structural decision. Each table has a JSON file in
[`data/schema/`](../data/schema/) describing its fields:

```json
{ "key": "status", "label": "Status", "type": "enum",
  "options": ["planned", "in progress", "done", "frogged"],
  "default": "done", "list": true, "filter": true }
```

That one object produces: a labelled `<select>` on the edit form, a badge in the list view, a filter
dropdown, and a validation rule rejecting anything not in `options`. There is no `Status` component
anywhere in the codebase.

The schema files are fetched **at runtime**, alongside the CSVs, not compiled into the bundle. So:

> **Adding a field is a data change, not a deploy.** Add a column to the CSV, add a field to the
> JSON, commit both. The form, the list, the filters and the validation all pick it up.

See [ADR 0005](adr/0005-schema-as-data.md).

A table can also declare rules that span fields. `statusDates` names an `enum` status field and maps
some of its options to `date` fields; the loader rejects a mapping that names a status or a field that
doesn't exist, and [`core/schema/statusDates.ts`](../src/core/schema/statusDates.ts) turns it into
the validation and form behaviour described under `squares.csv` above:

```json
"statusDates": {
  "field": "status",
  "dates": { "planned": "planned_date", "in progress": "started_date", "done": "done_date", "blocked": "blocked_date" },
  "implies": { "blocked": ["done"] }
}
```

### Field types

`id`, `text`, `textarea`, `number`, `date`, `bool`, `enum`, `ref`, `reflist`, `color`, `colorlist`,
`url`, `image`.

A type is defined in two halves, deliberately split:

- **[`src/core/schema/validate.ts`](../src/core/schema/validate.ts)** — parsing and validation, pure
  TypeScript. This half has to run in Node during the build.
- **[`src/ui/fields.tsx`](../src/ui/fields.tsx)** — the `Input` and `Display` components.

For most types that really is all there is: a rule about a string, and a control that edits one.
`image` is the exception, and an earlier version of this page promised it would not be ("one entry
in each, nothing else changes"). The two entries exist, and they are the small part. An `image`
cell is a pointer to a *file*, and a file is something the rest of the system had never had to
write, delete, or check for. That is its own section: [photos](#photos-a-cell-that-points-at-a-file).

`colorlist` is `color`'s multi-value counterpart, the same `;`-joined-single-cell pattern `reflist`
uses for `extra_yarns` rather than a second field or a join table — `yarns.hex` is one (`"#2a7f8c"`,
or `"#2a7f8c;#a7c7e7"` for a variegated colourway). `swatchField` names the column, and every colour
in it is drawn filling whatever shape holds the yarn — the `Swatch` circle, a square's glyph, one wedge
of it. A single hex value is already a valid one-item `colorlist`, so existing single-colour data reads
unchanged. See [ADR 0019](adr/0019-multiple-colours-per-yarn.md).

*How* those colours are drawn is a second, optional field: a table can set `patternField` to name a
sibling `enum` column (`yarns.pattern`: `solid` / `print` / `speckled`), read alongside `swatchField`
everywhere that column is. `print` (or a blank cell) is equal parallel stripes, no colour primary — the
default from [ADR 0021](adr/0021-colourway-as-stripes-clipped-to-its-shape.md). `speckled` instead
treats the *first* colour as a base fill and scatters the rest across it as small repeating dot
clusters, for a yarn that is mostly one colour with a few flecked accents rather than genuinely
striped shades. See [ADR 0024](adr/0024-speckled-yarn-pattern.md).

A `ref` field can also set `"quickCreate": true`, which adds a "+ New &lt;thing&gt;" affordance to
the field's picker that opens a full inline form — every field on the target table except its id,
rendered with the same `fieldRenderers` the main record form uses — and creates the row without
leaving the current form. `squares.design_id` and `designs.source` both use it: most squares turn out
to be a one-off design, and most designs cite a source already on file, so a separate "new X" screen
for every one was pure friction. A `ref` field inside the quick-create form that is itself
`quickCreate` gets its own nested "+ New", one level deep — `designs.source`, reached while
quick-creating a design from inside a square, is the case that motivated it. See
[ADR 0010](adr/0010-quick-create-instead-of-folding-designs.md) and
[ADR 0018](adr/0018-full-inline-quick-create.md).

A `ref`/`reflist` field is edited through a live-search combobox, not a bare `<select>` — practical
once a table has more than a handful of rows, e.g. one design per square. (A `ref`'s is a combobox
in the ARIA sense too: `role="combobox"` on the box, a `listbox` of `option`s, and
`aria-activedescendant` following the arrow keys, so a screen reader reads each option as it is
reached.) `"searchFields"` on the
field names which fields on the *referenced* row the search matches against (`squares.design_id` sets
`["name", "source"]`, so picking a design searches by book as well as by name); omit it to search
every field on the referenced row. See
[ADR 0014](adr/0014-live-search-combobox-for-every-ref-field.md).

A `ref` field can also set `"detailFields"` — fields on the *referenced* row shown as a small
annotation line under the chip, but only on the record detail page (list rows and the edit form are
unaffected, since `Display` is what `RecordDetail` renders and nothing else calls). `squares.json`
sets `["source", "construction_type"]` on `design_id`, so a square's page shows which book and which
construction the design uses without a tap through to the design itself. Resolved through
`refDisplayLabel`, the same label a filter dropdown or sort would show — a nested `ref` (a design's
`source`) reads as the source's name, not its row id.

A `ref` or `reflist` field can set `"pickerFields"` in the same shape, for the other end of the
field's life: fields on the referenced row shown as a second, smaller line under each **option in
the picker**. `squares.design_id` sets `["source", "construction_type"]`, so two designs both called
"Granny Square" can be told apart by their book; `main_yarn` and `extra_yarns` set
`["skeins", "partial_skein", "is_too_low"]`, so a yarn that has run out says so before it is chosen
and not after the square is half made. It is a separate knob from `detailFields` and not one list
used twice because the two answer different questions - stock matters while choosing a yarn and is
noise under the chip on a finished square.

Both lines are produced by one pure function, `refAnnotation` (`core/schema/search.ts`): each field
as `Label: value`, joined with ` · `, blank fields left out. A `bool` is written as its label alone
when set and not at all when not - "Too low", never "Too low: no". And both are part of the data
contract: `buildSchemaSet` rejects a `detailFields` or `pickerFields` entry that is not a field on
the referenced table, since a misspelt key would otherwise just show nothing and look like a blank
row.

A `ref` picker lists at most 50 options at a time, in title order. When more match, the last line of
the list says how many ("Showing the first 50 of 213 - type to narrow") - a cut list that does not
say it is cut reads as "that row does not exist".

A `number` field can set `"stepper": true` to say that it is a **running count**, moved by one far
more often than it is retyped. `yarns.skeins` is the case: a skein gets used up, or one more turns
up at the bottom of a bag. The form then puts a − and a + either side of the box (which can still be
typed into), and the record page shows the same pair next to the value, where each tap is saved at
once as an ordinary one-field edit - the only place a record page writes without opening the form.
The arithmetic is `stepCount` in `core/schema/validate.ts`: blank counts as 0 and the buttons never
go below 0. It is a flag and not the behaviour of every `number` because a one-tap write is only
safe on a field where "one more" is a meaningful thing to say; a weight or a row count would get it
by accident.

Three more knobs live on the *table*, not a field:

- `titleFallback` — a template like `"{product_id} ({name})"`, shown when `titleField` is blank
  instead of the bare row id, resolved by `titleFor()` in `core/schema/types.ts`. See
  [ADR 0013](adr/0013-title-fallback-template.md).
- `hideFromNav` — keeps a table out of the bottom nav while leaving it fully addressable, for a table
  like `sources` that exists to be pointed at by a `ref` field rather than browsed on its own. See
  [ADR 0012](adr/0012-hidden-tables-for-lookup-only-data.md).
- `searchFields` — which of *this* table's own fields the list's search box matches against.
  `designs.json` sets `["name"]`, so searching the Designs list matches the design's name and not the
  source it resolves through; omit it to search every field, right for a table with few enough fields
  that "search everything" is the honest default.

A field can also set `"sortable": true` to appear as a sort option in that table's list, alongside the
built-in sort by id and by title (`designs.source` uses it — see the sort control in
[app-architecture](05-app-architecture.md#the-generic-crud-components)). Every sort — built-in or
field-based — breaks ties by title, then id, so the order is always fully determined instead of
falling back to whatever order the rows already happened to be in. Sorting on a field with
`inheritFrom` resolves the same *effective* value filtering does (`squares.construction_type` is
sortable and inheriting at once), for the same reason: sorting on the raw cell would strand every
square that inherits its construction at whichever end of the order an empty string lands on.

A `"filter": true` field of `number` type filters as a min–max slider running from 0 to the highest
value currently in the data, rather than as pills of the distinct values present. `yarns.skeins` uses
it: "how many colours do I have at least 2 skeins of" and "which am I nearly out of" are both range
questions, which a pill per exact skein count could not answer. There is no per-field setting for this
— the type decides. See [ADR 0034](adr/0034-numeric-filters-are-min-max-sliders.md).

A `"filter": true` field of `date` type filters as an inclusive **from-to range**, either end
optional, with one-tap shortcuts for this week, this month and the last 30 days. All four of a
square's dates (`planned_date`, `started_date`, `done_date`, `blocked_date`) use it, which is what
makes "everything done this month" or "blocked since the 1st" askable at all. A blank date is outside
every range: a square with no `done_date` is not "done this month". Again the type decides, with no
per-field setting. A shortcut fills in the two dates it stands for on the day it is tapped; what is
saved is those dates, not the phrase "this month" - see
[ADR 0038](adr/0038-date-filters-save-absolute-ranges.md) for what that costs.

And a table can set `"derivedFilters"` — filters computed by hopping through a `ref` field to a field
on the table it points at, for filtering by something the table does not store directly.
`squares.json` filters by `source` this way, hopping `design_id` to the design's `source`, since a
square does not store a source itself. See
[ADR 0015](adr/0015-derived-filters-instead-of-a-materialised-column.md).

A field can also set `"inheritFrom": { "via", "throughField" }` — the same via/throughField hop
`derivedFilters` uses, but resolved against the field's *own* value instead of used as a separate
filter: if the field is blank, read `throughField` off the row `via` points at instead. `squares.json`
sets it on `construction_type` (`{ "via": "design_id", "throughField": "construction_type" }`):
leaving a square's own construction type blank means the design's applies, and setting it overrides
the design for that square alone. `effectiveValue()` (`core/schema/search.ts`) resolves it — own value
if set, else the hop, else blank — and both the read view and the edit form call it, so a blank field
shows what it actually resolves to rather than looking like a forgotten one. See
[ADR 0016](adr/0016-field-level-inherited-values.md).

Marking such a field `"filter": true` (as `squares.construction_type` now does) filters on that
*resolved* value too, not the raw stored cell — `RecordList`'s filter descriptors call
`effectiveValue()` the same way the read view and form do, so a square that inherits its
construction from its design is filtered correctly even though its own cell is blank. Filtering on
the raw cell would only ever match the rare overriding square. See the "Consequences" section of
[ADR 0016](adr/0016-field-level-inherited-values.md), which flagged this as the one thing the
original change deliberately left undone.

A table can also set `"defaultSort"` — `{ "key": "...", "direction": "asc" | "desc" }` — the sort a
list opens with the first time it is visited on a device, before the person picks one of their own
(which is then remembered locally — see [app-architecture](05-app-architecture.md#state)).
`designs.json` sets `{ "key": "source" }` so the Designs list opens grouped by source instead of by
id, since browsing "everything from this book" is the more common way to want to see it. `key` is
`"id"`, `"title"`, or a field marked `"sortable": true`.

`defaultSort` can also set `"thenBy"` (plus optional `"thenDirection"`), a second key breaking ties on
the first — `squares.json` sets `{ "key": "main_yarn", "thenBy": "construction_type" }` so the Squares
list opens grouped by colour, then by construction within a colour, rather than falling straight
through to the generic title/id tie-break. `key`/`thenBy` only *seed* the list's sort the first time it
is opened on a device: from there, the person can add, remove and reorder sort keys of their own
choosing in the sort panel (any number, not just two), and what they build is what gets remembered —
see [ADR 0020](adr/0020-default-sort-secondary-key.md) for why `thenBy` exists as a schema field at all,
and [ADR 0023](adr/0023-priority-ordered-multi-key-sort.md) for the person-editable list it now seeds.

## Photos: a cell that points at a file

An `image` field holds a repo path, and the photo is a JPEG committed at that path:

```
squares.csv      id,…,photo
                 S012,…,data/images/squares/S012-a1b2c3d4e5f6.jpg

data/images/squares/S012-a1b2c3d4e5f6.jpg       ← about 100 KB, square
```

The CSV stays text a spreadsheet can open, and the bytes sit beside it in the same repo, in the
same commit, under the same history. This is the **pointer and payload** split (messaging people
call it a *claim check*): the small thing that travels everywhere carries a reference, and the big
thing is stored once and fetched by whoever needs it. Why the payload is in the repo at all, rather
than somewhere built for images, is [ADR 0045](adr/0045-photos-are-files-in-the-repo.md).

`squares` has one, `photo`. Its column is not in `squares.csv` yet and is not needed there: the
first sync that writes the table appends every schema field the file lacks (`toFile` in
[`sync.ts`](../src/core/store/sync.ts)), so the column arrives with the first edit, as any new
field's does. Adding it by hand would rewrite every row of a file the app commits to all the time.

### The path is written once

`{dataDir}/images/{table}/{rowId}-{token}.jpg`, where the token is twelve random hex characters
(`imagePath` in [`core/image/paths.ts`](../src/core/image/paths.ts)).

A path is **immutable**: once a file is committed at it, nothing ever writes that path again.
Replacing a photo makes a new token, so a new path, so *the cell changes*. That one decision is
what lets a photo ride on everything that already exists. A changed cell is a field-level operation
in the queue, it merges last-writer-wins like any other field, it shows up in the commit message,
and a copy of the bytes cached on a device can never be stale because the name it was cached under
will never mean anything else. It is the same idea as a content-hashed asset filename
(`index-BX3k9.js`), and it costs the same thing: old files do not get overwritten, so something has
to delete them. See [ADR 0046](adr/0046-photo-paths-are-immutable.md).

The row id in the name is for people. It keeps the folder readable and makes the next rule visible
in a directory listing. Nothing reads it back to decide which row a file belongs to - the cell is
the only pointer - so a file named by hand (`data/images/squares/front.jpg`) is equally valid.

### One file, one row

A `ref` field needs integrity in one direction: the yarn a square names must exist, and a yarn no
square uses harms nothing. A photo needs it in **both**:

- a cell must point at a file that exists, inside its own table's folder
- a file under `{dataDir}/images/` must be pointed at by exactly one row

The second half is there because of what an unreferenced file is: 100 KB that no screen will ever
show and no code will ever clean up, in a history that keeps it forever. `validateImages`
([`core/image/validate.ts`](../src/core/image/validate.ts)) checks both, and unlike every other
rule it cannot do so from the tables alone - it takes the list of files that exist as a second
input. Where that list comes from, and whether a failure blocks, differs between CI and the app;
see [the data contract](06-operations.md#the-data-contract).

`validateValue`'s own `image` case only judges the string: blank, or a relative `.jpg` path with
forward slashes and no `..`. That is the split to keep in mind - *shape* is a property of a cell,
*existence* is a property of the repo.

### What it costs

- **Git never forgets a blob.** 400 squares at 100 KB is 40 MB, and every replaced photo stays in
  history as well. Removing a file shrinks the checkout, not the clone. GitHub is comfortable with
  repos far larger, but this is the first thing in the project that grows without bound.
- **The repo is public, so the photos are.** A removed photo is still in an old commit. The app
  re-encodes every picture through a canvas before it stores it, which drops the camera's metadata
  (EXIF, GPS position), and the data check refuses a file over 150 KB so that a camera original
  cannot be dropped into the folder by hand.
- **Deleting a row in a spreadsheet leaves its file behind**, and the data check then fails until
  the file is deleted too. The app removes a photo when *its own* edit is what un-referenced it
  ([sync engine](04-sync-engine.md#photos-file-changes-are-derived-not-queued)); it does not go
  looking for loose files to delete, because a file nothing points at might be one a person is
  about to point a row at.
- **A photo cannot be bulk-edited or searched.** The field is left out of both: one file belongs to
  one row, and a path would match a search for "images" or "jpg" on every square that has one.

## Schema evolution policy

**Additive by default.** Adding a field is always safe: the writer appends the column, existing rows
get an empty value, and validation only complains if you mark it `required`.

**Renaming a field is a two-step.** The app matches on the column key. Rename in one commit and old
data silently reads as blank. Instead: add the new column, copy the values (a spreadsheet or a
throwaway script is fine), then remove the old one in a later commit.

**Removing a field is safe but not destructive.** Delete it from the JSON and the app stops showing
it — but the CSV column survives, because the writer preserves unknown columns. You have to remove
the column from the CSV separately. That asymmetry is deliberate: it means a schema mistake never
costs data.

**Changing a type is checked at the boundary.** Narrow `text` to `enum` and the next build fails,
naming every row that does not fit. Which brings us to the last point.

## Schema-on-read, enforced on write

CSV is a schema-on-read format: the file cannot reject a bad row, so nothing stops a hand-edit from
introducing a status of `dune` or a `main_yarn` pointing at a yarn that does not exist.

So enforcement moves to the pipeline. `validateDataset` runs in two places — in the app before a
sync, and in [`scripts/build-data.ts`](../scripts/build-data.ts) during the build, where it fails
CI. Same function, same rules, so the app's beliefs and CI's enforcement cannot drift apart. That is
a **data contract test** at the boundary where data enters the system. `validateImages` is held to
the same arrangement for the rule that involves files.

Details in [operations](06-operations.md).
