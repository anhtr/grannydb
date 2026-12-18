# 5. App architecture

## Module boundaries

```
src/
  core/            no React. Pure TypeScript, testable without a DOM.
    csv/           parse, serialize, row operations
    schema/        types, loader, validation, search/filter/sort resolution, cross-table counts
    github/        config, HTTP client, snapshot reads and single-file byte reads, the file
                   listing, commits, auth
    image/         photo paths and their naming rule, the one-file-one-row check, the search
                   for an encoding that fits the size budget (the encoder itself is passed in),
                   and the arithmetic of the photo editor: the four-corner shape, the warp that
                   straightens it, the colour correction, and reading the printed photo page:
                   its layout, its markers, the square on it and the colour of its paper and greys
    project/       project.json: parse, validate, read start date, targets and time zone, apply key edits
    prefs/         device-local app preferences (per-table list filters/sort, auto sync, theme,
                   whether photos are colour corrected)
    date.ts        today in the project's time zone, calendar days as integers, and the one
                   definition of a week (Monday first)
    timeline.ts    finished squares bucketed by day, week and weekday, with moving averages
    store/         change queue, merge, sync and when to run it automatically, the offline
                   snapshot cache, persistent-storage requests, the downloadable backup, photo
                   bytes on the device, fetching the ones it lacks, the plan of file changes a
                   sync makes, the app store
  ui/              shared React: primitives, field renderers, generic list/detail/form
    photo/         the `image` field's control and the editor it opens, a list row's photo with
                   its glyph as the fallback, and the things that need a browser: decoding a
                   picked file onto a canvas, reading and painting pixels, encoding a canvas as JPEG
  features/        one folder per screen that is more than "a table"
  app/             router, hooks, shell, service-worker registration, the install prompt, the
                   theme choice
  sw/              the service worker itself (plain JS, shipped unbundled)
scripts/           the data pipeline, the icon generator and the version reader (run in Node)
```

**The rule that matters: `core/` imports no React.** Two reasons, both practical.

First, [`scripts/build-data.ts`](../scripts/build-data.ts) imports `core/csv` and `core/schema`
directly and runs them in Node during the build. The rules CI enforces and the rules the app
believes are literally the same code, so they cannot drift.

Second, everything interesting — CSV round-tripping, queue collapsing, replay semantics, the whole
commit protocol - is testable by calling functions. All but eight of the test files run in a plain
Node environment with no DOM. That is why the tests are fast and why they are about behaviour
rather than markup.

The one deliberate deviation from the original plan: field types were going to live entirely in
`core/schema/fieldTypes.tsx`. They ended up split — validation in
[`core/schema/validate.ts`](../src/core/schema/validate.ts), rendering in
[`ui/fields.tsx`](../src/ui/fields.tsx) — precisely to keep `core/` React-free. Adding a field type
touches both halves.

## Extension points

Four places designed to be extended. Adding a feature should mean touching one of them, not
threading a change through the app.

### 1. Add a field → edit JSON

Add a column to the CSV and an entry to `data/schema/<table>.json`. Form control, list column,
filter and validation all appear. No code, no deploy.

### 2. Add a table → add a schema file

Create `data/schema/things.json`, add `"things"` to `tables.json`, create `data/things.csv`. You get
a nav tab, a list with search and filters, a detail view, an editor, and validation. `App.tsx`
resolves table routes generically from `schemas.order` — it has no idea which tables exist. Set
`"hideFromNav": true` in the schema to skip the tab for a table that exists mainly as a lookup for
other tables' `ref` fields — it stays fully routable at `/things`, just off the tab bar. See
[ADR 0012](adr/0012-hidden-tables-for-lookup-only-data.md).

### 3. Add a field type → two entries

A `parse`/`validate` case in [`core/schema/validate.ts`](../src/core/schema/validate.ts), and an
`Input`/`Display` pair in [`ui/fields.tsx`](../src/ui/fields.tsx). This is the path for `rating`,
`multi-enum`, `duration` - any type whose value is the whole of the thing.

`image` took those two entries and a good deal more, and the reason is worth generalising: its
value is a *pointer*, and the thing pointed at lives outside the table. Everything the two entries
do not cover is about that other thing - storing it on the device, committing and deleting it,
checking it exists. A type like that is not an extension of the field registry; it is a small
subsystem that happens to plug in there.

#### Where the photo code sits, and why it is split

```
core/image/paths.ts          what a photo path is                            pure
core/image/validate.ts       the one-file-one-row rule                       pure
core/image/encodePolicy.ts   which size and quality to try next              pure, encoder injected
core/image/quad.ts           the four corners, and when they are unusable    pure
core/image/homography.ts     the warp from those corners to a square         pure
core/image/levels.ts         colour correction from a white and a black dot  pure
core/image/page.ts           the photo page's layout, read and printed       pure, data
core/image/markers.ts        the four corner markers in a photo              pure
core/image/pageFind.ts       the page from its markers, the square on it     pure
core/image/pageShading.ts    the page's paper and greys → a colour fit       pure
core/image/shading.ts        that fit applied to one pixel                   pure
core/store/imagePlan.ts      file adds and deletes for a sync                pure
core/store/photos.ts         bytes on the device (IndexedDB)                 no React
core/store/photoLoader.ts    device first, then the repo, four at a time     no React, I/O injected
ui/photo/decode.ts           file → canvas                                   needs a browser
ui/photo/pixels.ts           canvas → numbers, numbers → canvas              needs a browser
ui/photo/encode.ts           canvas → JPEG bytes                             needs a browser
ui/photo/PhotoEditor.tsx     the corner-marking dialog                       React
ui/photo/PhotoInput.tsx      the Input and Display for the registry          React
ui/photo/PhotoOrGlyph.tsx    a list row's photo, or what it showed before    React
ui/useOnScreen.ts            whether a row is near the screen                React hook
app/usePhoto.ts              a path → something an <img> can show            React hook
```

The line between the `core/` files and the rest is the `core/` rule doing its job. A canvas does not
exist in Node, so anything touching one cannot be in `core/` - but the *decisions* around the
canvas can. `encodeWithinBudget` is the clearest case: finding the largest JPEG under 100 KB is a
search over sizes and qualities, and the search does not care what produces the bytes. So it takes
the encoder as an argument (`encodePolicy.ts`), the browser hands it `canvas.toBlob`
(`ui/photo/encode.ts`), and a test hands it a function that returns a byte count. This is
**dependency injection** at its plainest, and the same move as `syncChanges` taking a `photos`
getter instead of importing the store: the part with the logic stays a function of its arguments.

`photoLoader.ts` is the same move a third time. Whether a photo comes from the device or the
repo, how many downloads run at once, when to stop after a failure - every rule is in
`createPhotoLoader`, which is handed the store, the network and the clock, and is tested with
fakes for all three. The app builds one with the real ones (`requestPhoto`), and `usePhoto` is
what is left for React: ask when the row is on screen, withdraw when it leaves, turn the bytes into
an object URL and revoke it after.

#### Showing a photo

Where a square has a photo and it can be shown, it takes the colour glyph's place in the list row
(`PhotoOrGlyph`, at the glyph's size so the row does not move) and appears large on the record page
(`PhotoDisplay`). Where it cannot - no token, offline with nothing held, a failed download, a file
missing from the repo - the list keeps the glyph and the record page says which, in a sentence. The
glyph is drawn at once and the photo swapped in when it arrives, so the list never waits for
photos and is never worse than it was without them.

No token means no photo, even one the device holds
([ADR 0052](adr/0052-photos-are-shown-only-with-a-token.md)). How the bytes are fetched, and the
rules that keep four hundred rows from becoming four hundred simultaneous requests, are in the
[storage layer](03-storage-layer.md#photos-read-through-four-at-a-time).

#### From a picked file to a stored photo

A picture becomes a photo in three steps, and `PhotoInput` offers no way round any of them:

```
file ── decodeImage ──▶ canvas ── PhotoEditor ──▶ square canvas ── encodeSquare ──▶ JPEG ≤ 100 KB
        upright, ≤ 2048 px        four corners,                    largest size and
        on the long edge          optional colour fix              quality that fits
```

**Where the file comes from.** Two hidden file inputs. "Choose photo" is an ordinary one. "Take
photo" is the same with `capture="environment"`, which on a phone opens the camera app and hands
back the picture it took; it is offered only where `(any-pointer: coarse)` matches, because on a
desktop browser `capture` means nothing and the button would open the same file chooser as the one
beside it. The page never opens a camera stream itself
([ADR 0050](adr/0050-the-camera-is-a-file-input.md)).

**The editor** ([`PhotoEditor.tsx`](../src/ui/photo/PhotoEditor.tsx)) is a modal dialog showing the
picture with a marker on each corner of the square. What comes out is the inside of that shape
pulled straight - a perspective correction, so a square photographed from any angle is stored as
if photographed from directly above
([ADR 0049](adr/0049-the-perspective-warp-is-hand-written.md)). The details that are decisions
rather than layout:

- **A marker's position is state in picture pixels, never in screen pixels.** The stage is a box
  with the picture's aspect ratio; markers are placed by percentage and a pointer is converted
  through the stage's bounding box. The numbers handed to the warp are therefore the numbers on
  screen whatever size the dialog is drawn at, and nothing has to be recomputed on resize or
  rotation.
- **Markers are real buttons.** A finger or mouse drags one (pointer events, with the pointer
  captured so the drag survives leaving the 44 px target, and `touch-action: none` so the browser
  does not take the gesture for a scroll). Tab reaches each in order, named "Top left corner" and
  so on, and the arrow keys move it - a five-hundredth of the picture a press, ten times that with
  Shift. A drag is never the only way to do something.
- **A loupe** shows the pixels under the marker being moved, magnified, on the far side of the
  picture from it - a finger covers exactly the thing it is trying to place. It is drawn only
  while a marker is being dragged or moved with the keys.
- **The result is shown as it will be stored**, redrawn on every move. A 192-pixel warp is a few
  milliseconds; the full-size one is run once, on "Use photo".
- **Shapes that cannot be straightened are refused, with the reason.** `quadProblem`
  ([`core/image/quad.ts`](../src/core/image/quad.ts)) rejects corners that are crossed over (the
  shape is not convex, or runs anticlockwise - a mirrored photo) or too close together, the
  outline turns red, and "Use photo" is disabled and described by the message.
- **It does not close on a click outside**, unlike the other dialogs. A drag that ends past the
  edge of the picture ends on the backdrop, and would throw away the corners just placed.
- **It is rendered through a portal to `<body>`.** The control sits inside the record's `<form>`,
  and a dialog inside a form submits it when Enter is pressed on one of its inputs.

**Colour correction** is a tick box in the editor, off unless the device last used it
(`Prefs.correctColours` - a habit of the person photographing, not a fact about a photo, so it is
a device preference and not a column). Ticked, two more markers appear, White and Black, to be put
on the white dot and the black dot of the card the square is photographed on. Each reads the mean
of a small disc of pixels; `levels` ([`core/image/levels.ts`](../src/core/image/levels.ts)) turns
the two readings into a lookup table per colour channel that maps them to fixed targets, and the
warp applies it as it writes each pixel. It refuses, with the reason, when the white reading has
clipped or the two are too close to measure a difference between
([ADR 0051](adr/0051-colour-correction-is-a-two-point-levels-fit.md)).

**The photo page** does the placing for the person. It is a printed sheet
([`public/photo-page.pdf`](../public/photo-page.pdf), linked from the editor) with a coded marker in
each corner, a frame to lay the square in, and a row of black-ink greys. When the editor opens it
runs `readPhotoPage` ([`core/image/pageFind.ts`](../src/core/image/pageFind.ts)) once, off the
first paint, behind a "Looking for the photo page" line:

- **Markers found** (three of the four are enough): the page's homography is fitted to their
  corners ([ADR 0054](adr/0054-the-photo-page-markers-are-found-by-hand-written-code.md)), the
  square is found inside the frame and its four corners go onto the handles - or the frame's, if no
  square is found. A handle the person has already moved stays where they put it.
- **Colour** comes from the page instead of the two dots: a flat field fitted to the paper round the
  frame and a curve per channel from the greys, applied in the warp
  ([ADR 0055](adr/0055-page-colour-correction-is-flat-field-and-a-grey-ramp.md)). The White and
  Black markers are not shown; the tick box is on by default and turns it off. If the page refuses
  (glare, too little paper, unreadable greys) the reason is shown and the box falls back to the
  two dots.
- **No markers**: the editor is exactly as above, with a link to print the page.

Detection only proposes. The handles can be dragged as always, and nothing is kept until "Use
photo" ([ADR 0056](adr/0056-the-photo-page-is-drawn-from-the-layout-the-app-reads.md)).

#### Three kinds of test for one feature

The editor is where the `core/` rule pays for itself a second time, and the split is finer than
"logic here, UI there":

| What | Where | Tested in | Why there |
|---|---|---|---|
| Which shapes are usable, the warp, the colour fit | `core/image/` | Node | Arithmetic on arrays of numbers. A chequerboard "photographed" at an angle is warped back and compared cell by cell. |
| Finding the photo page, the square on it, its colour | `core/image/` | Node | The page is rendered from its own layout through a camera, a tinted uneven lamp, haze and noise, and what is found is checked against where it was put. |
| Which marker moves, what the keys do, when Use is refused | `PhotoEditor.tsx` | jsdom, with `pixels.ts` replaced | Needs elements and events, but no real pixels. |
| `getImageData`, `drawImage`, `putImageData` | `ui/photo/pixels.ts` | by hand, in a browser | jsdom has no canvas. Each function is one or two canvas calls around something already tested. |

The third row is the honest one. A test double for the canvas would be testing the double, so the
part that cannot be tested automatically is made as small as it can be and kept free of decisions -
the **humble object** pattern. What automated tests cannot tell you (does a finger drag work, is
the JPEG really under the budget) was checked by driving the editor in a real browser against a
synthetic photo with known colours and corners.

### 4. Add a custom screen → `FIXED_ROUTES`

Non-table screens (Progress, Settings, Sync) are entries in `FIXED_ROUTES` in
[`App.tsx`](../src/app/App.tsx). A table that wants a custom list registers a renderer in
`TABLE_LIST_OVERRIDES` and inherits everything else: `squares` does, for the colour swatches; `yarns`
does, for the skeins-left/partial-skein badges and the active/usage information below; and `designs`
does, for its squares-used count — none of which a generic row has a field type to show, because none
of them are schema fields (see [ADR 0022](adr/0022-computed-counts-and-a-recordlist-escape-hatch.md)).

The detail view has a smaller counterpart, `TABLE_DETAIL_EXTRAS`, which *adds* read-only sections
under the generic `RecordDetail` rather than replacing it — so the fields, edit and delete stay
schema-driven. `App.tsx` passes the section in through `RecordDetail`'s `extra` prop instead of
`RecordDetail` looking it up, which keeps `ui/` from importing `features/`. `yarns` uses it for
[`YarnCombinations`](../src/features/yarns/YarnCombinations.tsx): the colour sets a yarn has been
worked in, split by whether it was the main colour or an extra, computed by `yarnCombinations` in
[`core/schema/relations.ts`](../src/core/schema/relations.ts) — the same read-time aggregation as the
usage counts, so it is a view over `squares`, not data anyone has to keep up to date. `designs`
uses it for [`DesignCombinations`](../src/features/designs/DesignCombinations.tsx): every square made
from the design, grouped by colour combination (`designCombinations`). Both render through one
[`ColourCombinationCard`](../src/ui/ColourCombinationCard.tsx) and group through one helper, so "what
counts as the same combination" (same main, same *set* of extras) is decided in a single place. The
yarn view also passes the card a `squareGroups` lookup, so each combination's square links are split
by the square's *effective* construction type (inherited from its design when the cell is blank);
the design view leaves it out, since a design's squares almost always share one construction.

`App.tsx` mounts the generic `<RecordList>` with `key={table}`, so switching tables (Designs → Yarns
in the bottom nav) always gets a fresh component instance instead of one React reuses in place —
otherwise the previous table's search text and in-memory filter state would leak into the next
table's list until something else happened to remount it.
`RecordDetail` and `RecordForm` are keyed per record for the same reason: following a link from one
record to another would otherwise keep the first one's state, including a delete waiting on
"Really delete".

## State

One store, [`appStore`](../src/core/store/appStore.ts), read by React through
`useSyncExternalStore`. No state library.

That is a real choice, not laziness. The app has exactly one dataset, one queue and one sync
operation. A store framework would add indirection around logic that is more valuable as plain
functions — and `core/store` staying framework-free is what lets the sync engine be unit-tested and
lets the same merge function serve both the screen and the commit.

```
appStore.state = {
  snapshot     // base data + schemas, pinned to a commit sha
  changes      // the pending operation log
  data         // snapshot + changes, recomputed on either change  ← screens read this
  project      // snapshot.project + pending `set` changes, the same way  ← Settings and Progress read this
  queueDurable // false once a queue write has failed; drives the storage warning
  online       // navigator.onLine; drives the reconnect and foreground re-reads, never a decision to skip a manual request
  updateReady  // a newer build is installed and waiting behind the "Reload" bar
  token, config, prefs, phase, syncing, lastSync, error, syncError
}
```

`data` is recomputed inside `set()` whenever `snapshot` or `changes` changes, so it can never be
stale relative to its inputs. Hooks in [`app/hooks.ts`](../src/app/hooks.ts) expose slices:
`useTable`, `useRow`, `useLookup`, `useProject`, `usePendingCount`, `useCanEdit`.

The Pending changes screen reads the queue through
[`describeChange`](../src/core/store/describe.ts), a pure function that turns one operation into
labelled "old → new" lines: field labels from the schema, references by the title of what they
point at, the old value from the base snapshot. It is in `core/` so the wording is unit-tested
without rendering, and so the queue's storage format (column keys, raw cells) never has to be
readable in its own right.

Two things on the Settings screen read the store's state and write nothing. **Download backup**
hands `snapshot.schemas`, `data`, `project` and `changes` to `buildBackup`
([`core/store/backup.ts`](../src/core/store/backup.ts)), a pure function that returns the document
described in [06](06-operations.md#backups); the component only turns it into a file
([`ui/download.ts`](../src/ui/download.ts)). It serialises tables with the same `toFile` the sync
uses, so "what the backup holds" and "what the next commit would hold" cannot drift apart. **About**
shows `__APP_VERSION__` and `__APP_RELEASED__`, constants Vite substitutes at build time from the
newest changelog heading ([ADR 0043](adr/0043-the-app-version-is-the-newest-changelog-heading.md)).
They are declared in [`globals.d.ts`](../src/globals.d.ts) and read only outside `core/`, which
also runs in Node where nothing substitutes them.

`reload()` guards against out-of-order responses with a ticket counter — a slow load kicked off
before a config change must not overwrite a fast one kicked off after it.

A `reload()` can also arrive unasked, when the app returns to the foreground with data over a
minute old ([`refresh.ts`](../src/core/store/refresh.ts),
[ADR 0037](adr/0037-re-read-on-return-to-the-foreground.md)). Screens therefore must not copy a row
into their own state and write the copy back. `RecordForm` keeps only the fields that were edited
and reads everything else from `data` on each render, so `save` receives the edited fields alone.

## When rendering fails

An uncaught error during a React render does not break one component; React 19 unmounts the whole
root. Here that means a blank page in the background colour, with nothing to say why, and on a
phone no console to look in. Worse, the edits that have not synced yet live in that device's storage
alone, and Settings → Download backup, the way to get them out, is on a screen that is now gone.

So the tree has two error boundaries ([`app/ErrorBoundary.tsx`](../src/app/ErrorBoundary.tsx),
[ADR 0044](adr/0044-error-boundaries-around-the-screen-and-the-app.md)), the React form of *fault
isolation*: a failure is caught at a known edge and kept from spreading past it.

- **Around the screen**, in `App`, keyed by the route. A crash on one screen replaces only that
  screen; the status bar and the nav stay, and tapping another tab mounts a fresh boundary, so the
  rest of the app (Settings and its backup above all) is still reachable.
- **Around `App`**, in [`main.tsx`](../src/main.tsx), the last resort for a crash in the nav, the
  status bar or the app's own hooks.

Either one shows the error's name and message, a Reload button, and, once data has loaded, a
Download backup button that builds the same document Settings does from `appStore.getState()`. The
fallback deliberately uses no store hooks and no shared components beyond markup and class names:
it is drawn because something else could not be, so it leans on as little of the app as it can.

What this costs: a boundary catches render errors only. A rejected promise or a throw in an event
handler is not a render error and still goes to the console, which is the right place for it,
because neither leaves the page blank.

## Routing

Hash-based, ~50 lines in [`app/router.ts`](../src/app/router.ts), no dependency.

GitHub Pages serves this from `/grannydb/` and has no server to rewrite deep links. With History API
routing, opening `/grannydb/squares/S001` directly asks the server for a file that does not exist —
the usual workaround being a `404.html` that re-serves the app. With a hash the browser never sends
the path at all. Deep links work, refresh works, the back button works, and there is no deploy trick
to remember. See [ADR 0007](adr/0007-stack-and-hash-routing.md).

Routes, matched most-specific first:

```
/                      → redirect to /squares
/stats /settings /sync → FIXED_ROUTES
/:table/new            → RecordForm
/:table/:id/edit       → RecordForm
/:table/:id            → RecordDetail
/:table                → RecordList (or an override)
```

Fixed routes are checked before `/:table` so `/settings` is not read as a table named "settings".

Record, edit and new screens carry a back link to their parent route (`PageHeader`'s `back`), since
an app installed to the home screen has no browser back button. It goes through `goBack` in
`router.ts`, which steps back through history when the entry behind the current one is the parent - so
list → record → back restores the list's scroll position and leaves no duplicate history entry - and
navigates there otherwise, e.g. on a record opened from a shared link. The form's Cancel does the same.
Which entry is behind is recorded on the entry itself: `navigate` pushes `{ from: <current path> }` as
its `history.state` (a replace keeps the entry's existing `from`). A variable holding "the page shown
last" would be wrong after the browser's own Back or Forward, where the page just left and the entry
behind are different pages; `history.state` travels with the entry through any traversal.

Every screen opens at the top (`ScrollToTop` in `App.tsx`, with the browser's own scroll
restoration switched off); a list puts back its own scroll position and search text when you return
to it in the same session (`listMemory` in `RecordList.tsx`). The browser cannot do this itself: it
restores scroll before React has re-rendered the list, onto a page that is still the short record
screen. `navigate` pushes history entries with `pushState` rather than assigning `location.hash`,
because a fragment navigation makes Chrome jump to the top before the list can save where it was.

## The generic CRUD components

Three components in `ui/` serve every table:

- **[`RecordList`](../src/ui/RecordList.tsx)** — search, sort and filter controls share a single row
  (search box plus a "Sort" and a "Filter" button, each opening its own panel) rather than each eating
  its own row, so the list below starts higher on the screen. Search reads across cells (restricted to
  the table's `searchFields` if it sets any, otherwise every field). Filters are built from fields
  marked `"filter": true` plus the schema's `derivedFilters`, and rendered as toggleable pills: plain
  fields are checkboxes, any number selected at once and OR'd together (an id matches if it equals
  *any* of the selected options), because "product line A or B" is a meaningful combination. A `number`
  field instead renders as a min–max slider (`RangeFilter`), 0 to the highest value in the data: two
  native range inputs stacked on one track, styled by `.range-pair` in `styles.css`. Its selection is
  saved as `[min, max]` with `''` at either end for "unbounded", so a thumb left at the top keeps
  meaning "or more" as the data grows — see
  [ADR 0034](adr/0034-numeric-filters-are-min-max-sliders.md). A `date` field renders as a from-to
  pair of native date inputs with shortcut pills (`DateFilter`), collapsed to a one-line summary until
  opened so that a table with several dates does not bury its pill filters; the matching, the saved
  `[from, to]` shape and the shortcuts are pure functions in
  [`ui/dateFilter.ts`](../src/ui/dateFilter.ts), tested without rendering anything - see
  [ADR 0038](adr/0038-date-filters-save-absolute-ranges.md). Every filter that is narrowing the list
  shows as a removable chip above the count ("Status: done, blocked ×", "Skeins: 2+ ×"), built by
  `filterChips` from the same descriptors, so what is hidden and why is on screen without opening the
  panel, and one tap undoes it. A filter past `SEARCHABLE_FILTER_THRESHOLD` (8) options —
  a square's Design or Main colour filter, easily past a hundred — renders as a search box instead of a
  flat pill row: empty, it shows only what is already selected; typing narrows to matches, the same
  "type to narrow, tap to toggle" pattern `RefListInput`'s multi-select `ref` picker already uses for a
  square's extra colours, so the app's two search-and-select affordances behave identically
  (`SearchableFilterPills` in `ui/RecordList.tsx`; see issue #4). `ListPrefs.filters` (`core/prefs`) stores each filter's
  selection as `string[]`, empty meaning "no filter". The sort panel offers id, title and any field
  marked `"sortable": true` as a priority-ordered list the person builds themselves — add a key, toggle
  its direction, reorder or remove it — not a single field-plus-direction pair; every rule breaks ties
  left by the ones before it, then title, then id, so the result order is always fully determined. See
  [ADR 0023](adr/0023-priority-ordered-multi-key-sort.md). When the first sort rule is on an `enum`,
  `ref`, `bool`, `number` or `date` field, the list is broken into headed runs with a count
  ("Main colour: 77 (Sunflower) · 5", "Done: November 2026 · 31") - a **control break** over the rows
  the sort has already put next to each other (`groupRows`), so grouping costs one pass and can never
  disagree with the order. Dates group by month; a sort by id, name, a computed count or free text,
  or one that leaves every run a single row, shows the list flat. The list opens on the schema's `defaultSort`
  (plus `defaultSort.thenBy`, or id if it sets neither) the first time it is visited on a device; after
  that, whatever filters and sort rules the person builds are saved to `Prefs.lists[table]`
  (`core/prefs`) and restored next time — device-local, not synced.
  A page can also pass `extraSortOptions`/`extraFilters` — the same shapes `sortableFields`/
  `filterFields` build from the schema, but supplied by the caller for a value that has no field to
  scan, e.g. a cross-table count; an extra filter is pills, a `kind: 'range'` slider or a
  `kind: 'date'` range (Yarns'
  squares-as-main and squares-as-extra counts, Designs' square count). `SquaresPage` uses it for
  **Any colour (main or extra)**, a filter over two columns at once (`squareYarnIds`), which no
  single field's flag could express. `YarnsPage` and `DesignsPage` both use this for counts computed by
  [`core/schema/relations.ts`](../src/core/schema/relations.ts); see
  [ADR 0022](adr/0022-computed-counts-and-a-recordlist-escape-hatch.md). The same module's
  `squareConstructionInsights` (construction-type tallies, colour imbalance, the colour count ×
  construction grid, and squares missing a main colour or design) backs the Progress screen's matching cards — the Squares list itself carries
  no summary header, on the reasoning that anyone wanting those numbers already has a dedicated screen
  for them.
  `identicalSquares` backs the Progress screen's "Identical squares" card: squares of any status that
  share a design, main colour and set of extras, using the same notion of "same combination" as the
  yarn and design detail views. Like the gap cards, it only renders when there is something to
  list, so a page with no duplicates stays quiet.
  `stashStats` backs the "Stash" card, the one card here about `yarns` rather than `squares`: whole
  skeins on hand, and the yarns flagged too low, used by no square, or with no colour recorded. It
  returns ids rather than counts, so the expanded card can link each yarn to its record. "Never
  used" is a join against `squares`, which is why it is computed here and not stored on the yarn.
  The "Over time" card ([`features/stats/OverTimeCard.tsx`](../src/features/stats/OverTimeCard.tsx))
  draws `squaresOverTime` from [`core/timeline.ts`](../src/core/timeline.ts): squares per week with a
  4-week moving average when collapsed; expanded, also the average per weekday (with this week's and
  last week's counts marked across it), squares per day with a 7-day average, and the running total.
  Weeks run Monday to Sunday everywhere — `weekdayIndex`/`weekStart` in
  [`core/date.ts`](../src/core/date.ts) are the only place that is decided — and today and the current
  week are drawn but left out of every average
  ([ADR 0029](adr/0029-monday-weeks-and-averages-over-complete-periods.md)). The charts are
  hand-drawn SVG sized by `useMeasuredWidth` (`ui/useMeasuredWidth.ts`); a tap or hover picks the
  point the readout line above each chart describes, defaulting to the latest.
  The Pace and "At this rate" tiles read the same day-by-day series through `paceOf`, but count
  today as a full day: recent pace is the squares in the last 28 days, today included, divided by
  four, and overall pace is squares per day since the start, times seven. So the tile dips a little
  each morning and recovers as the day's squares come in — wanted on a tile, where it reads as
  "where today leaves me", and not on a trend chart. The tile and the chart's last average point can
  therefore differ slightly.
  With a `target_date` and a `target_squares` in `project.json`, a full-width "Finish by" tile sits
  under those two. It is `requiredPace` from the same module: the squares left divided by the days
  left, today and the target day both counted, as a weekly rate, set against the Pace tile's figure.
  "At this rate" projects the current pace forward to a date; this one works back from a date to a
  pace, and past the date it reports how far over rather than a rate that can no longer be met.
  Pace and the Over time card count a finished square by its `done_date` (falling back to
  `blocked_date` if a hand edit left it blank); lists and the Progress cards that show a square's
  date show the date of its *current* status (`statusDate`).
  "Today" everywhere — those calculations and the date a new square defaults to — comes from
  `today(timeZone)` with the project's `time_zone` (`useToday` in `app/hooks.ts`), falling back to
  the device's own zone when the project sets none
  ([ADR 0030](adr/0030-project-time-zone-as-an-iana-name.md)).
  List rows generally float their badges to one side (`BadgeStack` in `ui/components.tsx`) so a long
  title or subtitle wraps under them instead of being truncated to make room.
  **Select** (shown when a token is saved) turns the rows from links into checkboxes and swaps the
  New button for a selection bar; **Change…** then opens `BulkEditDialog`
  ([`ui/BulkEdit.tsx`](../src/ui/BulkEdit.tsx)) to set one field on every ticked row. The dialog is
  a view over a pure function, `planBulkEdit` in
  [`core/schema/bulk.ts`](../src/core/schema/bulk.ts): it previews how many rows will change, how
  many already hold the value and which would break a rule and are left alone, and Apply queues
  exactly that plan through `appStore.saveMany`. A status that carries a date asks for the day,
  which is what lets a batch of squares be blocked "last Sunday". Only rows the list is currently
  showing count as selected, so narrowing the filters after ticking can only shrink a batch. Why it
  is planned row by row and not queued as one "bulk" operation:
  [ADR 0041](adr/0041-a-bulk-edit-is-planned-per-row-before-it-is-queued.md). The dialog's focus
  handling (focus in on open, Escape, focus back on close, Tab kept inside) is `useDialog` in
  [`ui/dialog.ts`](../src/ui/dialog.ts).
  The **Sort** and **Filter** panels use the same hook without `modal`: each is a `role="dialog"`
  that takes focus when it opens, closes on Escape and returns focus to its button, while the list
  behind stays live. They take focus on the panel itself, not on its first control, because the
  Filter panel can open on a search box and focusing that on a phone would raise the keyboard over
  the filters.
- **[`RecordDetail`](../src/ui/RecordDetail.tsx)** — every field via its `Display`, an optional
  `extra` slot for computed sections (see `TABLE_DETAIL_EXTRAS` above), edit and delete, a link to
  the underlying CSV on github.com. A `number` field marked `"stepper": true` (a yarn's skeins) is
  the exception to "via its `Display`": with a token saved it is shown between a − and a + that save
  on each tap (`CountStepper`), see [02](02-data-model.md#field-types). Above the fields, **Previous · n of N · Next** steps through the
  list in the order it was last shown: `RecordList` leaves its row order in
  [`ui/listOrder.ts`](../src/ui/listOrder.ts) and the record page reads it back, rather than
  re-running a filter-and-sort pipeline whose inputs only the list has. It falls back to id order
  when the list has not been opened this session, and steps with a history *replace* so Back still
  returns to the list - see
  [ADR 0039](adr/0039-previous-and-next-follow-the-list-as-last-shown.md). Confirming a delete lists every row whose `ref`/`reflist` field
  still points at the record (`referencesTo` in `core/schema/relations.ts`), because a dangling
  reference fails the data check on the next deploy. It warns rather than blocks: repointing the rows
  afterwards is a legitimate order to do things in.
- **[`RecordForm`](../src/ui/RecordForm.tsx)** — every field via its `Input`, validation on save
  including referential integrity, sticky save bar.
  On a table with `statusDates`, changing the status goes through `changeStatus` (date the new
  status, clear later ones) and save also checks `statusDateIssues`; quick-create does the same.
  A save that fails validation scrolls to and focuses the first field with an error. A new record
  with nothing filled in is not saved at all, since a row of bare defaults takes an id that is never
  handed out again. Nor is any record while an inline "+ New …" form has something typed in it: a
  submit from inside that form adds its row instead (Android's keyboard can send Go as a key the
  browser does not report as Enter, so `QuickCreate`'s own Enter handler never sees it and the browser
  submits the record's form), and any other submit waits with a note. Without this the record was
  saved without its design, the leave guard kept you on the form, and the form, now numbered from the
  data that held the first save, saved the finished record as a second one. Leaving with
  unsaved edits asks first: in-app navigation goes through a guard the form installs with
  `setLeaveGuard` (`app/router.ts`), and closing or reloading the tab through `beforeunload`. "Unsaved"
  includes a half-filled inline "+ New …" form, which reports itself to the record form through
  `DraftReporterContext` (`ui/fields.tsx`), since its draft lives in its own state, not the record's. The
  browser's own back gesture cannot be stopped from a hash route, so that one path is unguarded.

Search, filter options and sort all read a `ref`/`reflist` field by its *resolved* value — a design's
name, not its `D03` id — via `searchText`/`refDisplayLabel` in
[`core/schema/search.ts`](../src/core/schema/search.ts), so a search for "granny stripe" finds a
square by design name and a filter dropdown lists design names instead of ids. The same module backs
the live-search combobox `ref`/`reflist` fields use in the form (see
[ADR 0014](adr/0014-live-search-combobox-for-every-ref-field.md)) and the cross-table hop a
`derivedFilters` entry reads through (see
[ADR 0015](adr/0015-derived-filters-instead-of-a-materialised-column.md)).

Search is still a linear scan over every cell on each keystroke, resolving any `ref`/`reflist` cell it
touches along the way. At 400 rows that is imperceptible, and an index would have to be kept in step
with the pending queue — complexity buying nothing.

## Mobile conventions

Used mostly one-handed, on a phone, sometimes standing up:

- **Bottom tab bar**, not top — thumb reach. `pb-safe` for the home indicator.
- **44px minimum touch targets** via the `tap-target` utility.
- **16px minimum font size on inputs**, otherwise iOS zooms the viewport on focus.
- **Sticky search** with `enterKeyHint="search"` and `inputMode` hints for the right keyboard.
- **Sticky save bar** so Save is reachable on a long form without scrolling.
- **Float on the measured footer.** Anything fixed above the bottom bar (the save bar, the "New"
  button) sits at `bottom: var(--footer-height)`, which `App.tsx` keeps equal to the bar's real
  height. The bar grows with the offline/update line and the home-indicator inset, so no constant
  offset is right on every phone.
- **A back link on every screen below a list**, because an app installed to the home screen has no
  browser back button (see Routing).
- **Tap-to-toggle chips** for multi-select instead of a `<select multiple>`, which is close to
  unusable on a phone. Selection order is shown, because for a square the order colours were worked
  in is real information.
- **Colour swatches everywhere** — the fastest way to recognise a square on a small screen. One
  yarn's colours are always equal stripes filling its shape; a wedge always means a separate yarn
  ([ADR 0021](adr/0021-colourway-as-stripes-clipped-to-its-shape.md)).
- **A value that already has a colour keeps it.** A square's status is coloured by the badge families
  the Squares list has always used — one mapping in [`ui/status.ts`](../src/ui/status.ts), `statusTone`
  for the badge and `statusMark` for a chart mark — so the Progress screen's status bar and the badge
  on a row agree by construction ([ADR 0025](adr/0025-one-status-one-colour-and-a-bar-drawn-to-the-goal.md)).
  Only a value with no colour of its own, like a design's source, draws from the categorical chart
  palette (`--color-chart-*`).
- **A count opens what it counted.** The Progress screen's Finished and Blocked tiles, each status
  in the By status card (bar segment, label and expanded row) and each row of Finished, by
  construction are **drill-downs**: they open the Squares list filtered to exactly those squares
  (`SquaresLink` in `StatsPage.tsx`). There is one mechanism, `openListFiltered` in
  `ui/RecordList.tsx`: write the list's saved filters (`Prefs.lists`), drop its remembered search and
  scroll, navigate. The list has only ever read its filters from prefs, so the Filter panel and the
  chips show the drill-down like any other filter and one tap removes it; a second, transient "view"
  passed alongside would be a state the panel could not show. The cost is that it replaces the
  filters the list had. A tally only links when every field it filters on is `"filter": true` in the
  schema.
- **Say that it worked.** Saving a record, deleting one, saving the project settings and every
  sync end in a one-line message above the bottom bars (`notify` in
  [`ui/toast.ts`](../src/ui/toast.ts), drawn by [`ui/Toaster.tsx`](../src/ui/Toaster.tsx)). It sits
  in a live region that is always in the document, so a screen reader announces it. One message at a
  time, the newest replacing the last: a stack would cover the list on a phone, at the cost of losing
  an Undo when a second message arrives on top of it. The message store is module-level and outside
  `appStore` because it is not application state - nothing saves it or reads it back. Sync messages
  are derived by comparing consecutive store states (`syncMessage`) rather than sent by the store,
  since `core/` cannot import `ui/` and most syncs are started by a timer, not a button. A delete's
  message carries **Undo** - see [04](04-sync-engine.md#taking-a-delete-back).
- **No hover-dependent affordances.**
- **Dark mode** follows `prefers-color-scheme` unless Settings → This device → Appearance says
  otherwise. Both palettes are defined explicitly in [`styles.css`](../src/styles.css), and one
  redefined `dark` variant there decides when the dark one applies - the system asks for it and
  the root element is not marked `data-theme="light"`, or it is marked `data-theme="dark"` - for
  the palette and for every `dark:` utility alike. The mark is set by `applyTheme`
  ([`app/theme.ts`](../src/app/theme.ts)) from `Prefs.theme`, by the bundle and not an inline
  script, which costs a possible flash on a cold start
  ([ADR 0042](adr/0042-the-theme-choice-is-applied-by-the-bundle.md)). Use `dark:` as usual; never
  write a `prefers-color-scheme` query in a component, which the setting could not override.

## Testing

[`src/core/__tests__/`](../src/core/__tests__/), run with vitest in a Node environment.

Coverage is deliberately concentrated where a bug loses data rather than annoys you:

| File | Covers |
|---|---|
| `csv.test.ts` | quoting, round-trip safety, unknown-column preservation, partial upsert, id generation |
| `queue.test.ts` | collapsing rules, replay ordering, field-level merge against remotely-changed data |
| `schema.test.ts` | field validation, schema loading errors, whole-dataset integrity |
| `sync.test.ts` | the full commit protocol against a fake GitHub, including conflict replay |
| `router.test.ts` | route matching and specificity ordering |
| `router.history.test.ts` | `navigate` pushing history without a fragment jump, `goBack` stepping back only to the page actually behind you, and the leave guard (jsdom) |
| `timeline.test.ts` | Monday-start weeks, day arithmetic across a DST change, and the Over time buckets and averages |
| `offline.test.ts` | the snapshot cache key and its shape guard, and the load falling back to the saved copy when every read path throws |
| `sw/__tests__/sw.test.ts` | the service worker in a fake worker global: what it precaches, what it serves, and that a cross-origin request is never intercepted |
| `bulk.test.ts` | the bulk-edit plan: per-row field diffs, status dates filled from the chosen day, rows skipped with the rule they would break |
| `ui/__tests__/BulkEdit.render.test.tsx` | the bulk-edit dialog mounted on the fixture data: the preview shown is the plan queued, one field-level operation per row (jsdom) |
| `ui/__tests__/RecordForm.render.test.tsx` | Save on a new record: nothing saved when untouched, or while an inline "+ New …" holds a draft; a submit from inside that draft adds the draft's row instead (jsdom) |
| `ui/__tests__/RefPicker.render.test.tsx` | the `ref` picker as a combobox: the roles and ids a screen reader follows, the arrow keys moving `aria-activedescendant`, Enter picking, the `pickerFields` line under an option (jsdom) |
| `backup.test.ts` | the downloadable backup: each CSV as the next sync would write it with pending edits applied, unknown columns and project keys kept, the queue alongside |
| `image.test.ts` | photo paths and renaming, the one-file-one-row check, the plan of file adds and deletes for each before/after pair, the device photo store and its sweep, the encode search against a fake encoder |
| `photoPage.test.ts` | the printed photo page: the marker codes stay far apart, the least-squares homography, markers found the right way up, the page mapped to within a pixel straight on, tilted and upside down and with one marker covered, a bright, a pale textured and a turned, not-quite-square square found to within a twentieth of an inch, the frame offered for an empty page, the colour of a square the same under a warm lamp and cool light, and glare refused |
| `imageWarp.test.ts` | the photo editor's arithmetic: which four corners are refused, the homography and its inverse, a chequerboard photographed at an angle coming back straight, and the colour correction - its targets, a tint removed, and the readings it refuses |
| `buildData.test.ts` | the data check run on a small repo built in a temp folder: a pointer with no file, a file with no row, a file over the size limit |
| `ui/__tests__/PhotoInput.render.test.tsx` | the photo control with the canvas stubbed: every picked file goes through the editor, the bytes are stored before the form hears the path, each replacement gets a new path, and the camera is offered only to a coarse pointer (jsdom) |
| `ui/__tests__/PhotoEditor.render.test.tsx` | the corner-marking dialog with the canvas stubbed: dragging and arrow keys move a marker and stop at the picture's edge, crossed corners and a misplaced colour marker refuse with the reason, Use hands back the shape that is on screen; on the photo page, the found corners and the page's colour fit are used, a corner already moved is kept, and a colour refusal falls back to the dots (jsdom) |
| `photoLoader.test.ts` | fetching photos against a fake repo, store and clock: nothing without a token, the device before the network, four downloads at once, a withdrawn request leaving the queue, one download for two askers, the pause after a failure, a missing file not asked for twice at one commit |
| `ui/__tests__/PhotoOrGlyph.render.test.tsx` | the glyph until a photo's bytes arrive and the photo after, the glyph and no request without a token, a request withdrawn when its row goes, no old photo under a new path, and what the record page says when a photo cannot be shown (jsdom) |
| `prefs.test.ts` | device preferences read back from storage; a missing or unknown theme reads as "system", and prefs saved before colour correction existed read as off |
| `theme.test.ts` | `applyTheme`: the `data-theme` mark and the two chrome-colour metas for each choice, and the mark removed for "system" (jsdom) |
| `appVersion.test.ts` | the version read from a changelog heading, and that the real changelog's first heading is one it can read |
| `app.render.test.tsx` | one end-to-end mount against a frozen fixture dataset (`src/core/__tests__/fixtures/data/`), not `data/*.csv` — real tracker data changes shape and content on its own schedule and has nothing to do with whether the app mounts |

`sync.test.ts` is the important one. It stands up a fake GitHub that enforces fast-forward-only ref
updates, then moves the branch in the window between our read and our write. That is the design's
central claim — a conflict is recoverable by replaying, not a lost edit — and it is worth testing
rather than trusting the prose. The same fake keeps binary blobs, lists its tree, and refuses a
delete of a file it does not have, so the photo half of a sync is tested as commits too: what was
added, what was removed, and that both sit in the one commit with the CSV.

`app.render.test.tsx` is a single smoke test, not a component suite. Typechecking cannot catch a
crash at mount (a hook called conditionally, a value read before it loads), and finding that out on
a phone is a bad way to find out. It mounts the whole app against a small fixture dataset — not the
real CSVs, which are live tracker data with no reason to stay shaped a certain way for a test's sake
— and asserts a few things rendered. There is deliberately no per-component coverage: rendering is
the least risky part of this app and the most churn-prone.
