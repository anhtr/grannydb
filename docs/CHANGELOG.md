# Changelog

What changed and when. One entry per shipped change, newest first.

Update this in the same commit as the change, not afterwards. See [README](README.md#keeping-these-current).

## 2026-12-18 - v0.1.71, one new square no longer becomes two

**App**
- **Finishing one new square no longer leaves a second, half-filled one behind** (S311 on 13 Dec,
  S313 on 14 Dec, S318 on 18 Dec). With a design half-typed in the inline "+ New design", the
  keyboard's Go key on Android could reach the square's form instead of the design's. The square
  was saved as it stood, without its design; the "discard changes?" guard then kept the form open,
  and the form, quietly renumbered to the next id, saved the finished square as a new one. A submit
  from inside the new design now adds the design, and Save waits, with a note, until the new design
  is added or cancelled. v0.1.70 put this down to a double tap; that was wrong, though its rule that
  an untouched new form is not saved stays.

**Under the hood**
- `RecordForm.tsx`: `onSave` refuses while `DraftReporterContext` reports a dirty inline draft, and
  routes a submit whose focus is inside one to that draft's Add button.
- `fields.tsx`: `QuickCreate` marks its box `data-quick-create` and its Add button
  `data-quick-create-add`, so the record form can find them.
- `RecordForm.render.test.tsx`: both paths, submitting straight through `requestSubmit` as the
  Android keyboard does.

## 2026-12-15 - v0.1.70, no more empty squares from a double tap

**App**
- **A new square, design or any other record is no longer saved empty.** The "New …" button on a
  list sits on the phone screen exactly where "Save" sits on the form it opens, so a quick double
  tap opened the form and saved it in one go, as a row holding only its defaults (S311 on 13 Dec,
  S313 on 14 Dec). Save on a new form that nothing has been filled in on now says so instead of
  saving.

**Under the hood**
- `RecordForm.tsx`: `onSave` returns early, with a warning toast, for a new record whose draft
  still equals its defaults.
- `RecordForm.render.test.tsx`: Save on an untouched new square writes nothing, and writes once a
  field is filled in.

## 2026-12-14 - v0.1.69, the photo page keeps black ink a dark grey

**App**
- **Photos on the photo page are no longer more contrasty than the page looks.** The black patch was
  corrected to near black, but black ink on office paper is a dark grey. It now goes to about 4% of
  the paper's brightness, which is what plain and ColorLok paper reach, and dark yarns come out
  lighter to match ([ADR 0055](adr/0055-page-colour-correction-is-flat-field-and-a-grey-ramp.md)).

**Under the hood**
- `pageShading.ts`: `INK_REFLECTANCE` (0.04) sets the black patch's target, in place of
  `BLACK_TARGET`. The two-dot correction is unchanged.
- `photoPage.test.ts`: the expected colours use the same target.

## 2026-12-14 - v0.1.68, the photo page on a sheet that is not lying flat

**App**
- **Squares photographed on the photo page could come out far too dark.** On a sheet lying on
  something soft, the grey patches sit a little off where a flat page would put them, and the black
  patch could be read half on the paper beside it. Every dark colour then went to black. Each patch
  and paper reading now finds the even middle of its patch nearby, so a curled sheet reads the same
  as a flat one ([ADR 0055](adr/0055-page-colour-correction-is-flat-field-and-a-grey-ramp.md)).
- **A curled sheet is no longer refused** as "markers do not line up". The markers may now be off
  one flat plane by three-quarters of a cell, not a sixth
  ([ADR 0054](adr/0054-the-photo-page-markers-are-found-by-hand-written-code.md)).

**Under the hood**
- `samplePage` takes a search distance and reads the most even disc within it; `page.ts` gains
  `PAPER_SEARCH` and `PATCH_SEARCH`, and `PATCH_RADIUS` shrinks from 0.3 to 0.2 of a patch so the
  disc can move and stay inside.
- `fitMarkers` tolerance: `side / 8` instead of `side / 36`.
- `photoPage.test.ts`: a fit shifted by up to 0.14 inch gives the same colours as the true one.

## 2026-12-14 - v0.1.67, the photo page

**A printable page to photograph squares on, which the app reads by itself.** Lay a square in the
frame, photograph the whole sheet, and the editor opens with the corners already on the square and
the colours balanced from the paper and a row of greys. The corners can still be dragged before
"Use photo".

**App**
- **The photo page** (`photo-page.pdf`, linked from the photo editor): US Letter, a coded marker in
  each corner, a 5.25-inch frame for squares of about 4 inches, ten black-ink greys, and a row of
  colour patches kept for a later, calibrated correction
  ([ADR 0056](adr/0056-the-photo-page-is-drawn-from-the-layout-the-app-reads.md)).
- **The editor finds the page and the square.** Three of the four markers are enough. The square's
  own four corners are found, so one that is not quite square or not quite 4 inches is cropped to
  its edges. A corner already moved is not moved again; an empty page puts the corners on the
  frame; no page leaves the editor as it was
  ([ADR 0054](adr/0054-the-photo-page-markers-are-found-by-hand-written-code.md)).
- **Colours on the page are balanced from the page.** A lamp brighter at one end of the sheet is
  evened out, and the greys set each channel, so the same square under a warm lamp and cool daylight
  comes out within a few levels. This is consistency between photos taken on the same printout, not
  true colour ([ADR 0055](adr/0055-page-colour-correction-is-flat-field-and-a-grey-ramp.md)). It is
  on by default there, and the photo says why when it cannot be done (glare, too little paper).

**Data**
- The Photo field's help text names the photo page. No column changes.

**Under the hood**
- New in `core/image`: `page.ts` (the layout), `markers.ts` (finding and decoding the markers),
  `pageFind.ts` (the page's homography, the square, `readPhotoPage`), `pageShading.ts` (the flat
  field and grey curves) and `shading.ts` (applying them).
- `homography.ts` gains `fitHomography` (least squares over any number of points, normalised),
  `multiply` and `invert`; `warpToSquare` takes an optional page shading. `levels.ts` exports its
  sRGB-to-linear table.
- `scripts/build-photo-page.ts` (`npm run build-photo-page`) writes the PDF from `page.ts` by hand;
  the PDF is committed in `public/` and precached with the shell
  ([operations](06-operations.md#the-pipeline)).
- `photoPage.test.ts` renders the page from its layout through a camera and lights and checks what
  is found; the editor tests cover the page path with `readPhotoPage` replaced.

## 2026-12-14 - v0.1.66, updates no longer leave a blank page

**App**
- **Accepting an update could leave the installed app opening to a blank page.** The new service
  worker could store the previous build's page, which asks for JS and CSS the new deploy no longer
  has. It now fetches every file it precaches from the network. If any file fails, the update does
  not install, and the current version keeps running until the deploy is complete
  ([ADR 0053](adr/0053-precache-past-the-http-cache.md)).
- A phone already stuck on a blank page recovers by itself: once every window of the app has been
  closed, the next launch picks up this version. Clearing the site's data also works.

**Under the hood**
- `src/sw/sw.js`: the install fetches each `PRECACHE` path with `cache: 'reload'`, throws on a
  response that is not `ok`, and `put`s them all once every one has arrived, instead of calling
  `cache.addAll`. `addAll` went through the browser's HTTP cache, and Pages serves files with
  `max-age=600` ([operations](06-operations.md#the-pipeline)).
- `sw.test.ts`: the fake cache has `put`, the fake fetch records its options, and two new tests
  check that every install fetch uses `reload` and that a 404 on the CSS rejects the install.

## 2026-12-14 - v0.1.65, photos: a photo per square

Last of three changes for a photo per square (issue #8), and the one that switches it on. **Squares
now have a Photo field.**

**Data**
- `squares` gains `photo` (type `image`). The schema changes; `squares.csv` does not, yet: the
  column is appended by the first sync that writes the table, as for any new field
  ([data model](02-data-model.md#photos-a-cell-that-points-at-a-file)).

**App**
- **Squares can have a photo.** Edit a square and take or choose one; the corner editor from
  v0.1.64 straightens it, and it syncs with the edit.
- **The photo replaces the colour glyph in the Squares list**, and shows large on the square's own
  page. The glyph is drawn first and the photo swapped in when it arrives, so the list never waits
  on photos.
- **Photos taken on another device are fetched from the repo** the first time they are shown, and
  kept on this device after that - for later visits and offline
  ([storage layer](03-storage-layer.md#photos-read-through-four-at-a-time)).
- **Only with a GitHub token.** Without one, every square shows its glyph, and the square's page
  says that a photo exists. An anonymous visitor to the public site sees no photos
  ([ADR 0052](adr/0052-photos-are-shown-only-with-a-token.md)).
- When a photo cannot be shown, the square's page says why: no token, the file missing from the
  repo, or a download that failed and will be tried again.

**Under the hood**
- New `core/store/photoLoader.ts`: the device's photo store first, then the repo, with at most four
  downloads at once, a queue a row leaves when scrolled past, one download per photo however many
  places ask, a minute's pause after a failure, and a missing file not asked for twice at one
  commit. Built from injected parts and tested in Node with fakes.
- New `apiBytes` (`core/github/client.ts`) and `readBytesAt` (`core/github/read.ts`): a file's raw
  bytes at a commit. `apiText` would have decoded a JPEG as UTF-8 and broken it.
- New `ui/photo/PhotoOrGlyph.tsx` and `ui/useOnScreen.ts` (an `IntersectionObserver`), so a row
  asks for its photo only when it is near the screen.
- `usePhoto` takes whether it is wanted, and its "not stored on this device" state is replaced by
  `unavailable` with a reason.

## 2026-12-14 - v0.1.64, photos: the camera and the corner editor

Second of three changes for a photo per square (issue #8): how a picture becomes a photo. **Still
nothing new on screen** - no table has a photo field until the last part, showing photos taken on
another device, is in. The control described here is what an `image` field gets once one exists.

**App**
- **Every photo is straightened.** After a picture is taken or chosen, an editor opens on it with a
  marker on each corner of a shape; put them on the corners of the square and the result is the
  square as if photographed from directly above, whatever angle it was really taken at. There is
  no way to skip it, so every stored photo is a true square
  ([app architecture](05-app-architecture.md#from-a-picked-file-to-a-stored-photo),
  [ADR 0049](adr/0049-the-perspective-warp-is-hand-written.md)).
- The markers drag under a finger or a mouse, and move with the arrow keys (Shift for bigger
  steps). A magnifier shows what is under the marker being moved, and a small copy of the result
  updates as they move. Corners that are crossed over or bunched together are refused, with the
  reason.
- **Take photo** opens the phone's camera and is shown on devices with a touchscreen; **Choose
  photo** picks an existing picture and is always there. The camera is the phone's own app, not a
  viewfinder in the page, so there is no camera permission to grant
  ([ADR 0050](adr/0050-the-camera-is-a-file-input.md)).
- **Correct colours**, a tick box in the editor, for a square photographed on a card with a white
  dot and a black dot. Two more markers go on the dots, and the photo's colours are shifted so the
  dots come out the same in every photo - which is what makes squares photographed in different
  light comparable. It says so, and will not apply, if the white dot is overexposed or the markers
  are not on two clearly different things. Off by default; the choice is remembered per device
  ([ADR 0051](adr/0051-colour-correction-is-a-two-point-levels-fit.md)).

**Under the hood**
- New in `core/image/`: `quad.ts` (the four corners and when they are unusable), `homography.ts`
  (the perspective matrix and the warp), `levels.ts` (the colour fit). All arithmetic on arrays,
  tested in Node - including a chequerboard drawn in perspective and warped back.
- New in `ui/photo/`: `PhotoEditor.tsx`, and `pixels.ts`, which holds every canvas call the editor
  makes so that the editor's behaviour can be tested in jsdom without one.
- New device preference `Prefs.correctColours`. Preferences saved before it read as off.
- The centre-crop the control used in v0.1.63 is gone; `PhotoInput` now always goes decode →
  editor → encode.
- Checked by hand in a real browser, which the automated tests cannot do: a synthetic photo with
  known corners and colours, driven with touch and with a mouse, came out square, under 100 KB,
  and with its colours recovered to within two levels.

## 2026-12-14 - v0.1.63, photos: the storage half

First of three changes for a photo per square (issue #8). This one is the part underneath: how a
photo is stored, synced and checked. **Nothing new appears on screen yet** - no table has a photo
field until the cropping editor and the display are in.

**Data**
- New field type **`image`**. The cell holds a repo path; the photo is a square JPEG of about
  100 KB committed at that path, `{dataDir}/images/{table}/{rowId}-{token}.jpg`
  ([data model](02-data-model.md#photos-a-cell-that-points-at-a-file),
  [ADR 0045](adr/0045-photos-are-files-in-the-repo.md)).
- A path is written once. Replacing a photo makes a new path, so a replacement is an ordinary
  change to a cell ([ADR 0046](adr/0046-photo-paths-are-immutable.md)).
- New rule in the data check, **one file, one row**: every photo cell points at a file that exists
  in its table's folder, and every file under `images/` is the photo of exactly one row. CI also
  fails a file there over 150 KB. The live data is unaffected - it has no `images/` folder and no
  `image` field.

**Sync**
- A sync now adds and removes photo files in the same commit as the CSV. Which files is worked out
  at sync time from what the tables pointed at before and after the queue is replayed; the queue
  itself still holds only field edits ([ADR 0047](adr/0047-file-changes-are-derived-at-replay.md)).
  Replacing a photo removes the old file, clearing it or deleting the record removes the file, and
  a new record renumbered at sync takes its photo's path with it.
- Photo bytes wait on the device in their own IndexedDB store, beside the queue rather than in it,
  and are written before the edit that points at them
  ([ADR 0048](adr/0048-photo-bytes-are-kept-beside-the-queue.md)). Bytes nothing points at any more
  are swept at start-up.
- If a queued photo's bytes are no longer on the device, the sync stops before committing and names
  the record, rather than commit a pointer to a file that is not there.
- A sync that changes photos makes one extra request, to list the repo's files. Other syncs make
  the same requests as before.

**Under the hood**
- `commitFiles` can delete a file (`{ path, delete: true }`) and uploads blobs at most four at a
  time. `listFiles` (`core/github/tree.ts`) lists the repo at a commit.
- New `core/image/` (paths, the file check, the search for an encoding under the size budget) and
  `ui/photo/` (decode, encode, the field's control). The control is a plain one for now: choose a
  file, centre-cropped to a square. Every picture is re-encoded through a canvas, which drops EXIF
  and GPS data.
- The backup is **format version 2**: it gains `photos`, the bytes of photos not yet synced
  ([operations](06-operations.md#backups)).
- The content security policy's `img-src` gains `blob:`, for showing a photo from bytes the page
  holds.
- An `image` field is left out of bulk edit and of search. A new record's photo path is renamed to
  the id the record is actually given on save.
- `buildBundle` takes the folder to look in and returns the issues it found, so the check can be
  tested against a repo built in a temp folder.

## 2026-12-14 - v0.1.62, an error message instead of a blank page

**App**
- When a screen fails to draw, it now says so, with the error's message, a **Reload** button and,
  once the data has loaded, **Download backup** for this device's data and unsynced edits. Before,
  React's response to the failure was to remove the whole page, leaving only the background colour,
  which is what a phone showed with no way to tell why.
- A failure on one screen leaves the nav working, so the other screens, Settings among them, can
  still be opened.

**Under the hood**
- Two error boundaries, `app/ErrorBoundary.tsx`: one around the screen in `App`, keyed by route, and
  one around `App` in `main.tsx` ([ADR 0044](adr/0044-error-boundaries-around-the-screen-and-the-app.md),
  [05](05-app-architecture.md#when-rendering-fails)).

## 2026-11-10 - v0.1.61, Settings: version, theme and a backup to download

**App**
- **Settings → About** shows which version is running and its date, with a link to this changelog.
  The version is the newest heading in this file, read at build time, so there is no second number
  to keep in step ([ADR 0043](adr/0043-the-app-version-is-the-newest-changelog-heading.md)).
- **Settings → This device → Appearance**: Match the device (the default, and what the app always
  did), Light, or Dark. Kept per device, like the other choices in that section.
- **Settings → Local data → Download backup** saves one JSON file holding every table and the
  project settings as this device has them, unsynced edits included - the one part of the data the
  repo does not already keep. Beside it, a button per table saves that table's CSV for a
  spreadsheet. Both are made in the page, so they work offline and without a token. The format is
  in [06-operations](06-operations.md#backups).

**Under the hood**
- The dark palette and every `dark:` utility now follow one rule, a `dark` variant redefined in
  `styles.css`: the system asks for dark and Settings has not said light, or Settings says dark.
  The choice is applied by the app's own script, not an inline one, because the content security
  policy allows none; a device whose choice differs from its system setting can see the other
  palette for a moment on a cold start
  ([ADR 0042](adr/0042-the-theme-choice-is-applied-by-the-bundle.md)).
- `Prefs` gains `theme`; an unknown stored value reads as "system".

## 2026-11-10 - v0.1.60, stash statistics on Progress

**App**
- New **Stash** card on the Progress screen, under "By colour". It always shows four numbers: whole
  skeins left (with how many yarns they are spread across, and how many more have a started skein),
  yarns flagged too low, yarns never used in a square, and yarns with no colour recorded.
- **Show yarns** expands the card to name the yarns behind each count, each one a link to its
  record. "Never used" lists the ones with yarn on hand first - bought and not yet worked - and the
  rest, which are records with nothing on hand either, after them in grey.
- The counts are computed from the Yarns and Squares tables each time (`stashStats` in
  `core/schema/relations.ts`), like the usage counts on the Yarns list. Nothing new is stored.

## 2026-11-10 - v0.1.59, a target date and the pace it takes

**App**
- **Settings → Project → Target date.** Set the day the last square should be finished and, with a
  target number of squares as well, Progress gains a full-width tile: "Finish by 30 June 2027",
  the squares a week that takes, how many squares that is over how many days, and how that compares
  with the current pace ("On track", or how many more a week are needed).
- Once the date has passed with squares still to go, the tile says how many days over it is and how
  many squares are left, rather than a pace that can no longer be met. With every square finished it
  says so.
- The existing "At this rate" tile is unchanged. It answers the opposite question - where the
  current pace lands - and still works with no target date.

**Data**
- `project.json` gains an optional `target_date` (`YYYY-MM-DD`). The data check fails a value that is
  not a date, or one before `start_date`; Settings will not save that pair either. The live
  `data/project.json` is untouched - the key is absent until a date is chosen in Settings.
- The sum is `requiredPace` in `core/timeline.ts`, pure and unit-tested. Today counts as a day to
  work in, the same choice the Pace tile makes, so the two rates are over the same kind of day; the
  target day counts too, since a square finished on it is on time.

## 2026-11-10 - v0.1.58, pickers and panels a keyboard or screen reader can follow

**App**
- The **Sort** and **Filter** panels are now proper dialogs. Opening one moves focus into it, Escape
  closes it, and focus goes back to the button that opened it. Before, focus stayed on the button
  and the panel's controls were only reachable by tabbing through the whole list first.
- The **design** and **colour** pickers now describe themselves as a combobox. A screen reader
  reads each option as the arrow keys reach it and says how many matches are left as you type;
  before, the highlight moved silently. Nothing changes for touch or mouse.
- The picker's options are no longer separate Tab stops: Tab leaves the picker, as it does in any
  other dropdown.

## 2026-11-10 - v0.1.57, reorder a square's extra colours

**App**
- **Extra colours** in the square form are now listed in the order they are stored, one to a line,
  and with two or more each has ▲ and ▼ to move it a place earlier or later. Before, the chips were
  shown in the yarn table's order with a small number on each, and the only way to change the order
  was to remove colours and add them back.
- Search matches still appear as chips underneath, and tapping a selected colour still removes it.
- A selected colour whose yarn no longer exists is now shown, marked "(missing)", so it can be
  tapped away. It used to be invisible in the form while still being reported as an error on it.

## 2026-11-10 - v0.1.56, the pickers say more about what is being picked

**App**
- Options in the **design** picker show the design's source and construction under its name, so two
  designs with the same name can be told apart.
- Options in the **main colour** and **extra colours** pickers show how many skeins are left, and
  "Partial skein" or "Too low" where those are set - a yarn that has run out says so before it is
  chosen. In extra colours the note is on the chips still on offer, not on those already picked.
- A picker with more than 50 matches now ends with "Showing the first 50 of N - type to narrow". The
  list was already cut at 50; it just did not say so, which made a missing row look like a row that
  did not exist.
- **Fixed:** a square's page was meant to show its design's source and construction in small print
  under the design chip (`detailFields`, v0.1.16) and never has. The schema loader did not read the
  setting, so the app never saw it. It does now.

**Data**
- New optional field knob on a `ref`/`reflist` field, `"pickerFields"`: fields on the referenced row
  to show under each picker option. Set on `squares.design_id`, `main_yarn` and `extra_yarns`.
- The data check now rejects a `detailFields` or `pickerFields` entry that is not a field on the
  referenced table. A misspelt key used to show nothing, silently.

## 2026-11-10 - v0.1.55, skeins go up and down with one tap

**App**
- A yarn's page now shows **Skeins left** between a − and a + (with a token saved). Each tap is
  saved straight away, so using up a skein no longer means Edit, find the box, retype, Save. The
  count never goes below 0, and the other button undoes a slip.
- The yarn form has the same two buttons either side of the Skeins box. The box can still be typed
  into, for a count that changes by more than one or two.

**Data**
- New optional field flag, `"stepper": true`, for a `number` that is a running count; set on
  `yarns.skeins`. No change to the CSV. A `number` without the flag behaves as before.

## 2026-11-10 - v0.1.54, select rows in a list and change them together

**App**
- Every list has a **Select** button next to its count (when a token is saved). It turns the rows
  into checkboxes and replaces the New button with a bar: how many are selected, **All**/**None**
  for the rows the list is showing, **Cancel**, and **Change…**. Search, sort and filters keep
  working while selecting, so "filter to done, select all" is three taps.
- **Change…** sets one field to one value on every selected row. Before anything is saved it shows
  what will happen: how many rows will change, how many already hold that value, and any that would
  break a rule and so will be left as they are, each with its reason ("S212 - Blocked is before Done
  (2026-11-09)"). Rows left alone stay selected afterwards.
- Changing the **status** of a batch asks for the day it happened, defaulting to today. That date
  fills the status's date where it is blank and never replaces one already recorded - so a dozen
  squares blocked last Sunday can be entered in one go on Wednesday, each keeping the day it was
  finished.
- Only rows on screen count as selected: narrowing the search or filters after ticking a row takes
  it out of the batch.

**Sync**
- A bulk change is queued as one ordinary field-level edit per row, written to the queue in a single
  step, so it syncs and merges exactly like the same edits made one at a time. Why not one "bulk"
  operation: [ADR 0041](adr/0041-a-bulk-edit-is-planned-per-row-before-it-is-queued.md).

## 2026-11-10 - v0.1.53, confirmation after save, delete and sync, with undo for delete

**App**
- Saving a record, deleting one and saving the project settings now each end in a short message at
  the bottom of the screen ("Saved square S212", "Deleted yarn 92 (Lagoon)"). Until now the only
  sign that any of them had worked was the screen changing. The message goes away by itself after
  four seconds, waits while a pointer or keyboard focus is on it, and is announced by a screen
  reader. Saving a form with nothing changed says nothing, because nothing was saved.
- The message after a **delete** has an **Undo** button, on screen for eight seconds. It puts the
  record back exactly as it was, including edits that were waiting to sync. Once the delete has been
  synced it can no longer be undone from the app, and Undo says so rather than failing silently.

**Sync**
- Every sync that finishes says so ("Synced 3 changes"), including the automatic ones, which until
  now were visible only as a number disappearing from the header. A sync that fails for a reason
  waiting will not fix says "Sync failed - see Pending changes"; one that merely could not reach
  GitHub stays quiet and retries, as before.
- Undoing a delete withdraws the delete from the queue and restores the pending change it had
  replaced, instead of queuing a second change that writes the row back. Why:
  [ADR 0040](adr/0040-undo-a-delete-by-withdrawing-it-from-the-queue.md).

## 2026-11-10 - v0.1.52, progress tallies open the squares they count

**App**
- On **Progress**, the **Finished** and **Blocked** tiles, every status in **By status** (its bar
  segment, its label above the bar, and its row when the card is expanded) and every row of
  **Finished, by construction** now open the Squares list filtered to exactly those squares. A
  number on Progress used to be a dead end: seeing "42 blocked" and wanting the 42 meant going to
  Squares and rebuilding the filter by hand.
- The list arrives with the filter showing as a chip like any other, so it is one tap to remove.
  It **replaces** whatever filters Squares had saved; the sort is kept, the search box is cleared.
- "To go" and a blank status have nothing to open and stay plain. So does any tally whose field is
  not marked `"filter": true` in `squares.json`.
- The status bar is now announced as a group of links rather than a single image.

## 2026-11-10 - v0.1.51, previous and next on a record

**App**
- A record page now has **‹ Previous · 3 of 42 · Next ›** above its fields, stepping through the
  list in the order it was last shown: same search, same filters, same sort. Reviewing a run of
  records no longer means going back to the list between each one.
- Back still returns to the list in one step, however many records were stepped through.
- Opened from a shared link or after a reload, where no list has been shown yet, the buttons step
  through every record by ID. A record the list was not showing (just created, or hidden by a
  filter) has no buttons. Why the record page reads the list's order instead of working it out
  again is [ADR 0039](adr/0039-previous-and-next-follow-the-list-as-last-shown.md).

## 2026-11-10 - v0.1.50, group headings in lists

**App**
- A list sorted first by a status, a reference, a yes/no, a number or a date is now broken into
  headed groups, each with its count: **Main colour: 77 (Sunflower) · 5**, **Status: blocked · 42**,
  **Done: November 2026 · 31** (dates group by month). Squares open grouped by main colour, since
  that is their default sort. Before, a sorted list was one unbroken run and where one value ended
  and the next began had to be read off each row.
- Nothing to set: the grouping follows whatever the first sort rule is, and lists sorted by ID,
  name, a computed count or free text stay flat, as does any list where every group would hold a
  single record. Rows with nothing in the field are headed **blank**.

## 2026-11-10 - v0.1.49, active filters shown as chips

**App**
- Every list now shows the filters that are narrowing it as chips above the count: **Status: done,
  blocked ×**, **Skeins: 2+ ×**, **Done: 2026-11-01 to 2026-11-30 ×**. Tapping a chip removes that
  filter; **Clear all** appears when there is more than one. The Filter button only ever showed a
  number, so finding out *which* filters were on meant opening the panel and reading down it -
  and filters are remembered between visits, so a list could be quietly short for days.
- The Filter button's count now comes from the same chips. A selection saved for a field the schema
  no longer has is not counted, since it filters nothing and no control could clear it.

## 2026-11-10 - v0.1.48, date filters

**App**
- A `date` field marked `"filter": true` now filters as a **from-to range**: two date boxes, either
  of which can be left empty, plus **This week**, **This month** and **Last 30 days** shortcuts.
  Before, dates could be sorted on but not filtered, so "what did I finish this month" had no
  answer short of scrolling. Each date filter sits collapsed in the Filter panel as its label and
  what it is set to, and opens on a tap.
- `squares.json` marks all four dates filterable (`planned_date`, `started_date`, `done_date`,
  `blocked_date`). No data change.
- A square with a blank date never matches a date filter that is set. Dates entered the wrong way
  round are read as the range they span.
- A shortcut saves the dates it stands for on the day it is tapped, not the phrase: "This month"
  left on over a month end keeps showing last month until it is tapped again. Why, and what the
  alternative would have cost, is [ADR 0038](adr/0038-date-filters-save-absolute-ranges.md).

## 2026-11-10 - v0.1.47, filter squares by any colour they use

**App**
- The Squares filter panel gains **Any colour (main or extra)**: pick one or more yarns and the
  list keeps every square that uses any of them, whichever role the colour plays. The existing
  Main colour filter only looked at `main_yarn`, and `extra_yarns` could not be filtered at all, so
  "everything with Sunflower in it" had no answer. Supplied by `SquaresPage` through `RecordList`'s
  `extraFilters`, over a new `squareYarnIds` in `core/schema/relations.ts`; no schema change.

## 2026-11-09 - v0.1.46, pending changes show what they change

**App**
- Each entry on the **Pending changes** screen now lists the fields it sets as
  **Label: old → new**, with references shown by name (a design's name, a yarn's name) instead of
  ids, and blank shown as *blank*. It used to list field names only. A new record lists the values
  it has; a delete names the record it removes. The old value is the repo's as last read, which is
  what the change will be replayed over.
- **Project settings** changes read "Target squares: 400 → 420" and link to Settings, instead of
  showing raw keys such as `target_squares`.
- Discarding a single change now takes a second tap (Keep / Discard), like Discard all.
- The wording lives in a new pure module, `src/core/store/describe.ts` (`describeChange`), with
  `projectKeyLabel` in `src/core/project`. Nothing about what is queued or committed changes.

## 2026-11-09 - v0.1.45, the last sync's warnings stay on the Sync screen

**Sync**
- Validation warnings from a sync are now **kept with the last sync** (`LastSync.issues`, capped at
  20 with the true count in `issueCount`) and shown on the Pending changes screen until the next
  sync. They used to live only in the result of pressing the Sync button, so an automatic push,
  which is most pushes, showed none, and a manual one lost them on leaving the screen. Each warning
  links to its record (or to Settings for `project.json`) and names the field by its label.
  `lastSyncFrom` in `src/core/store/sync.ts` builds the record; no change to what is committed.

## 2026-11-09 - v0.1.44, confirm before forgetting the token or moving pending edits

**App**
- **Forget token** in Settings now takes a second tap ("Really forget"), and says what it costs:
  the device goes back to read-only, and any unsynced edits stay put but cannot be pushed until a
  token is saved again. It used to act on the first tap.
- Saving a new **Data location** while edits are waiting now stops to say so. The queue is one per
  device, not per location, so those edits would be pushed to the new repo or branch; the prompt
  offers to review and sync them first, to cancel, or to switch and take them along. With nothing
  pending it saves straight away, as before.

## 2026-11-09 - v0.1.43, re-read on return to the foreground

**Sync**
- Coming back to the app now **re-reads the repo** when the data on screen is more than a minute
  old, or is the device's saved copy. Before, a tab left open kept showing whatever it read at
  start-up until Settings → Reload from GitHub was pressed, and handed out ids from that stale
  list. Policy in the new `src/core/store/refresh.ts` (`foregroundRefreshBlocker`), shaped like
  `autoSync.ts`; the read is quiet, so a failure leaves the screen as it was instead of swapping in
  the offline copy. See [ADR 0037](adr/0037-re-read-on-return-to-the-foreground.md).
- The record form now sends **only the fields that were edited** when saving an existing record,
  and shows the current value of the rest. It used to copy the whole row at the first keystroke,
  which was harmless while the data underneath could not change mid-edit; with a background
  re-read it would have queued every stale field and reverted another device's edit.

## 2026-11-09 - v0.1.42, try again from the load-error screen

**App**
- The screen shown when the first load fails and there is no saved copy to fall back on now has a
  **Try again** button, ahead of the link to Settings. Most first loads that fail do so for want of
  signal, and the only way to retry used to be reloading the page. When the browser reports no
  connection the screen says so, and that the app retries by itself once it is back (it already
  did; nothing said so).

## 2026-11-07 - v0.1.41, colour count × construction

**App**
- New **Colour count × construction** card on the Progress screen, under "By colour": a table of
  how many squares use 1, 2, 3… distinct colours (main plus extras), split into solid and holey
  columns. Counts every status, like "By colour", and reads each square's effective construction,
  so a blank cell takes the design's. Rows run without gaps up to the most colours any square uses;
  a square with no colours is left out. Extra columns appear only if some square has a construction
  outside the schema's options, or none at all. Computed in the same pass as the other construction
  tallies (`colourCountByConstruction` on `squareConstructionInsights`) — no new data.

## 2026-11-07 - v0.1.40, squares split by construction on each yarn

**App**
- On a yarn's detail view, the square links under **Used as main** and **Used as extra** are now
  split by construction type (solid, then holey, labelled), so it is easy to see whether a colour
  is balanced across both. Reads each square's effective construction, so a blank cell takes the
  design's. A value outside the schema's options still shows, after the known ones; a square with
  no construction at all goes last, unlabelled. No new data.

## 2026-10-26 - v0.1.39, a blanket layout preview

**Scripts**
- New `npm run plot-blanket` ([`scripts/plot-blanket.ts`](../scripts/plot-blanket.ts)) writes
  `out/blanket-layout.pdf` and `out/blanket-layout.csv`: the squares on file on a 20 x 20 grid,
  construction type checkered, main colour ranked by hue across and CIE L* lightness down. Squares
  are matched to cells by minimum-cost assignment; a print yarn may sit near any of its colours, a
  speckled one near its base colour. Read-only — `position` is not written.
- `--seed N` draws one of the many near-best alternative layouts instead of the single best one,
  reproducibly, by shuffling tie order and nudging colour targets by up to `--jitter` cells.
- `--spread-prints` deals each print yarn's squares evenly across its colours.
- `--separate-prints [weight]` keeps print squares from touching at sides or corners, by
  hill-climbing on top of the assignment. Output file names now include the options used.
- `--extra-colours` breaks ties between squares of the same main yarn and construction by their
  extra colours, as a second assignment stage, and draws the extras as a band along each square's
  top edge. Seed nudges are now per yarn colour, so those ties survive a seed.
- `--separate-identical [weight]` keeps squares with the same main yarn and set of extra yarns
  from sharing a side (diagonals allowed). It runs in the same local-search pass as
  `--separate-prints`, now generalised as `refine`, which runs after the extras tie-break and keeps
  extras a strict tie-breaker.
- Colour maths moved out of `plot-yarn-colours.ts` into `scripts/lib/colour.ts`, shared by both plots.

## 2026-10-24 - v0.1.38, a yarn stash colour plot

**Scripts**
- New `npm run plot-yarns` ([`scripts/plot-yarn-colours.ts`](../scripts/plot-yarn-colours.ts))
  writes `out/yarn-colours.pdf`: current single-colour yarns placed by HSV hue and CIE L*
  lightness, labelled by name. Multi-colour and non-current yarns are skipped and listed on stdout.
- New dependency-free PDF writer in `scripts/lib/pdf.ts`, so the script adds no packages.
- `out/` is gitignored.

## 2026-10-24 - v0.1.37, a new record never overwrites one with the same id

**Sync**
- A new record's queued change is now marked `create: true` (`RowChange.create`, set by
  `AppStore.save` when the record does not exist yet). Before writing, the sync checks each marked
  record against the fresh read; if the repo already has that id, the record takes the next free id
  instead of being written over the existing one. Every queued reference to it (`ref` and
  `reflist` fields) is moved to the new id too, as are edits made while the push was in flight.
  New `src/core/store/renumber.ts` (`resolveIdClashes`, `renumberChanges`). See
  [ADR 0036](adr/0036-renumber-a-clashing-new-record-at-sync-time.md).
- A record that this device already pushed, whose queue was never trimmed, is recognised by its
  content and not renumbered, so replaying it still commits nothing.
- `SyncResult.renumbered` and `LastSync.renumbered` list what moved. The Sync screen shows them
  until the next sync, with a link to each record's new id.
- The Sync screen's "New S120" label now comes from the flag, falling back to the old check for
  changes queued before this version (which carry no flag and sync exactly as before).

**Tests**
- New `renumber.test.ts`: renumbering, references and lists following, ids already queued being
  skipped, in-flight edits, and the flag surviving a collapsed edit.
- `sync.test.ts`: a clash renumbers instead of overwriting, is re-checked after the branch moves,
  is not triggered by this device's own already-pushed record, and never applies to a plain edit.

## 2026-10-24 - v0.1.36, no rollback after a sync

**Sync**
- Fixed: for up to a minute after a sync, the app showed the data from *before* the push, and a
  record added in that window was given the id the push had just used — so syncing it would have
  overwritten the pushed record. The cause was the browser's HTTP cache answering the "which
  commit is newest?" request, which GitHub marks `max-age=60`; the timing matched the Pages deploy,
  but signed-in reads never touch the deployed copy. See
  [ADR 0035](adr/0035-never-cache-the-branch-head.md).
- That request now revalidates every time (`cache: 'no-cache'`; an unchanged answer is a free 304).
  This also covers Refresh and the fresh read a sync makes before committing.
- The reload after a sync reads the commit it just made by sha (`readFromApi`'s new `at`, through
  `readSnapshot` and `appStore.reload(at)`), without asking for the head at all.
- `RequestOptions` gains `cache`.

**Tests**
- `sync.test.ts`: the head request is sent with `no-cache`, and a read at a known commit makes no
  head request.

## 2026-10-24 - v0.1.35, numeric filters are sliders

**Lists**
- Every `number` field marked `"filter": true` now filters with a min–max slider, 0 to the highest
  value in the data, instead of "N+" threshold pills. Yarns' Skeins left can now answer "up to 1" and
  "2–4", not just "2 or more". The panel shows the selection beside the label ("Any", "2+", "up to
  5", "2–5"). See [ADR 0034](adr/0034-numeric-filters-are-min-max-sliders.md).
- Yarns gains two slider filters: Squares (main) and Squares (extra), the same computed counts its
  sort already offered.
- Designs gains a Squares slider filter, on the square count its sort already offered.
- `FilterDescriptor` is now a union of `PillFilterDescriptor` and `RangeFilterDescriptor`
  (`kind: 'range'`, `max`, `value`). The `multi` flag and the radio-pill rendering it switched on
  are gone; only the threshold filters used them.
- A range is saved in `ListPrefs.filters` as `[min, max]`, `''` meaning unbounded. A filter saved
  by the old "3+" pills (`["3"]`) still reads as "3 or more".

**Schema**
- `FieldDef.filterMode` is removed, along with its loader check and its use in `yarns.json`; the
  field type alone decides. A schema still setting it loads and the key is ignored.

**Tests**
- New `src/ui/__tests__/RecordList.range.test.ts` for saving, reading and matching a range.

## 2026-10-24 - v0.1.34, install alongside other apps on the same github.io origin

**Install**
- Fixed: the manifest's `id` (`"./"`, added in v0.1.33) resolves against the *origin*, not the
  manifest's directory, so grannydb claimed `https://anhtr.github.io/` as its identity and blocked
  installing other project pages from the same origin. `id` is removed; identity is `start_url`
  again (`/grannydb/`), as before v0.1.33. An install made from v0.1.33 should be uninstalled and
  installed again. See [ADR 0033](adr/0033-no-manifest-id-on-a-shared-origin.md).
- New `src/sw/__tests__/manifest.test.ts` resolves the identity as browsers do and fails if it
  leaves the app's own scope.

## 2026-10-24 - v0.1.33, sync on its own, and a complete offline install

**Sync**
- The queue now pushes itself: 30 seconds after the last edit, when the app is hidden or shown
  again, when the connection comes back, and at start-up if edits are waiting. Each edit resets the
  timer, so a burst of edits is one commit. Policy in `src/core/store/autoSync.ts`; reverses the v1
  "Why not auto-sync" decision. See
  [ADR 0032](adr/0032-sync-automatically-when-there-is-a-connection.md).
- An automatic push that cannot reach GitHub is not reported (the device is offline; the queue says
  what is waiting). Any other failure is, and turns the header badge amber.
- Settings → This device → Sync automatically turns it off per device (new `Prefs.autoSync`,
  default on). The Sync button still works either way.
- The first edit of a session asks for persistent storage (`src/core/store/persistence.ts`), so the
  browser does not evict an unsynced queue. Settings shows whether it was granted.

**Offline and install**
- The service worker precaches the manifest and icons as well as the shell, so an installed app
  launches offline with its own icon and splash. Their contents feed the worker version.
- The app checks for a newer worker each time it returns to the foreground.
- Settings → This device offers the browser's install prompt where there is one
  (`src/app/install.ts`), and explains Add to Home Screen where there is not.
- A status line above the nav now says when the device is offline even if the data on screen was
  read live, and what will happen to an edit.
- Manifest gains `id`, `lang`, `dir`, `categories` and `prefer_related_applications`. (The `id`
  was wrong: it resolved to the origin root, not `start_url`. Removed in v0.1.34.)

## 2026-10-21 - v0.1.32, polish

**App**
- The form's Save bar and a list's "New" button float on the bottom bar's measured height
  (`--footer-height`, set in `App.tsx`) instead of a fixed 64px, so the offline/update line and an
  iPhone's home-indicator inset no longer cover them.
- Record, edit and new screens have a back link to the list (or record) above the title, and a
  record's header shows its title ("92 (Lagoon)") with the id underneath instead of the bare id.
- Coming back to a list from a record puts you where you were, with your search still typed in
  (for the session; filters and sort were already remembered). Every other screen opens at the top,
  and tapping the tab you are already on scrolls back to the top.
- The record form takes you to the first field with a problem when Save finds one, and asks before
  throwing away unsaved edits, a half-filled "+ New design" included (Cancel, the back link, a nav
  tab, or closing the tab).
- Deleting a record that other records still point at (a yarn some squares use, a design) lists
  them in the confirmation, since the data check rejects a dangling reference. Delete still works.
- Each screen sets the page title ("Squares · grannydb"), so tabs and history entries are told apart.
- An empty table says so ("No designs yet") instead of "No designs match"; a search or filter that
  matches nothing offers a button that clears it.
- The colour editor's RGB boxes are their intended narrow width again (they had stretched to full
  width and wrapped, squeezing the add/remove buttons off the row); add/remove are outlined buttons
  and the reorder arrows have a larger tap area.
- A checkbox field (Partial skein, Too low) shows its name once, beside the box, instead of also as a
  heading above it.
- Settings: each label is tied to its box (tapping it focuses the box, screen readers announce it),
  and Enter in the token box saves the token.
- A long sort rule no longer squeezes the list's search box: the Sort button's field name truncates,
  keeping the direction arrow or "+N", and the full rule is in its tooltip.
- Enter (the phone keyboard's Go/Done key) no longer submits the whole form from inside a picker.
  In a design or colour picker it chooses the highlighted match (arrow keys move the highlight,
  Escape closes it); in the extra-colours search it adds the first match; inside an inline
  "+ New design" form it adds that design.
- The design and colour pickers list matches in natural order ("77" before "129"), as the lists do;
  keep showing the current choice while you search; and, on a touch screen, scroll up when opened so
  the results are not under the Save bar or keyboard.
- Pending changes name fields by their labels ("Status, Blocked, Notes") in full instead of truncated
  column keys, mark a record that is new, and link to the record.
- The active bottom-nav tab is announced as the current page to screen readers, and Escape closes the
  Sort and Filter panels.
- On a narrow phone the Sort panel wraps each rule's buttons under its name instead of cutting the
  name to two letters, and the Sort and Filter panels stop above the bottom bar instead of running
  under it.
- Progress tiles keep a figure like "194 / 400" on one line on the narrowest phones.
- The keyboard's Search key in a list's search box puts the keyboard away so the results show (the
  list already filters as you type), and every search box has an accessible name.
- Tapping Delete scrolls "Really delete" into view; the reference warning above it had pushed it under
  the bottom bar.
- Fixed: opening another record straight from a record page (a colour chip, a square in the delete
  warning) kept the first page's state, so a delete you had started was already armed on the next
  record.
- Web addresses inside text fields (a design's notes holding the pattern's page) are tappable links,
  and long addresses wrap instead of running off the card.

## 2026-10-18 — v0.1.31, a date per status

**Data**
- `squares.csv`: the single `date` column is replaced by `planned_date`, `started_date`, `done_date`
  and `blocked_date`, straight after `status`. Backfilled from git history by
  `scripts/migrate-status-dates.ts` (kept as the record): every finished square's `done_date` is its
  old `date`, so pace and charts are unchanged; 23 squares that were switched from done to blocked
  get the day of that commit, in the project's time zone, as their blocked date; the 64 entered
  already blocked get their old date for both. See
  [ADR 0031](adr/0031-a-date-per-status-backfilled-from-git-history.md).
- New schema block `statusDates` (squares only). `validate-data` now requires a date for each
  square's current status, rejects a date for a status not yet reached, and requires dates in
  workflow order.

**App**
- The square form shows the four dates after Status. Changing the status fills that status's date
  with today if blank (blocked also fills a blank done date) and clears the dates of later statuses;
  a new square starts with today as its done date. Save reports any broken rule on the field.
- Squares list rows and the Progress screen's square lists show the date of the square's current
  status. Pace and the Over time card use the done date.

## 2026-10-18 — v0.1.30, a project time zone

**Data**
- `data/project.json` gains an optional `time_zone`, an IANA name such as `"America/Chicago"`.
  `validate-data` rejects a name the runtime doesn't recognise. Unset (the default) means each
  device uses its own zone, which is what every device did before.

**App**
- Settings → Project has a Time zone picker (every IANA zone the browser knows, plus "Device's own").
  Saved and synced like the start date and target.
- What day "today" is now comes from that zone: the default date on a new square (in the full form
  and in quick-create) and, on the Progress screen, the Pace window, the "At this rate" date and the
  Over time card's today and current week.

**Core**
- `today(timeZone)` in `core/date.ts`, with `isValidTimeZone` and `deviceTimeZone`; `ProjectInfo`
  gains `timeZone`; `useToday()` in `app/hooks.ts`. See
  [ADR 0030](adr/0030-project-time-zone-as-an-iana-name.md).

## 2026-10-18 — v0.1.29, Pace is the last 28 days, today included

**App**
- The Pace tile is now the squares finished in the last 28 calendar days, *today included*, divided
  by four ("last 4 weeks"; fewer days early in a project). Today counts as a full day, so the pace
  dips a little as each new day starts and climbs back as that day's squares are added. This
  replaces v0.1.28's last-four-full-weeks figure, which hid today altogether.
- The "overall" figure counts today the same way: squares per day since the start, today included,
  times seven.
- The Over time card is unchanged: its averages still leave today and the current week out, so the
  tile and the chart's last average point can differ slightly. See the amended
  [ADR 0029](adr/0029-monday-weeks-and-averages-over-complete-periods.md).

## 2026-10-18 — v0.1.28, Pace counts full weeks

**App**
- Fix: the Pace tile read low. It averaged a 28 × 24-hour window ending at the current moment — so a
  barely-started today counted as a full day — and, by reading square dates as UTC midnight, dropped
  a day at the far end while still dividing by four weeks. On 18 October it showed 11.3 a week where
  the last four full weeks averaged 13.0.
- Pace is now the average of the last 4 full Monday–Sunday weeks, the same number as the Over time
  card's latest moving-average point ("last 4 full weeks"; fewer early in a project, and "—" before
  the first full week). The "overall" figure is squares per full day since the start, times seven,
  and now shows even without a start date (counting from the first square).
- Fix: "At this rate" dated the last square by adding whole rounded-up weeks to today, up to six
  days late. It now uses the exact rate; the "Nw" figure still rounds up.

**Core**
- `paceOf` in `core/timeline.ts`, covered in `timeline.test.ts`. See the amended
  [ADR 0029](adr/0029-monday-weeks-and-averages-over-complete-periods.md).

## 2026-10-18 — v0.1.27, "Over time" on Progress

**App**
- New **Over time** card on the Progress screen, after "By status", collapsed by default. Collapsed:
  finished squares per week (Monday to Sunday) as columns, with a 4-week moving average line.
  Expanded adds: the average number of squares on each weekday, with this week's and last week's
  counts marked across each column; squares per day with a 7-day moving average; and the running
  total. Tapping or hovering a chart shows that point's numbers in the line above it.
- Today and the current week are drawn faded and left out of every average, so a Monday morning
  doesn't drag the trend down. See
  [ADR 0029](adr/0029-monday-weeks-and-averages-over-complete-periods.md).

**Core**
- `core/date.ts` gains `dayNumber`/`dayString`/`dayLabel`, and `weekdayIndex`/`weekStart` — the
  project's single definition of a week, Monday first. New `core/timeline.ts` (`squaresOverTime`)
  computes the card's series; covered by `timeline.test.ts`.
- `useMeasuredWidth` moves from `StatsPage.tsx` to `ui/useMeasuredWidth.ts`, now shared by the status
  bar and the charts.

## 2026-10-17 — v0.1.26, project start date and target are data

**Data**
- New `data/project.json`: `{"start_date": "2026-07-03", "target_squares": 400}`. The project's
  start date and target square count move out of each browser's `localStorage` and into the repo,
  so every device agrees on them. `"goal": 400` is removed from `data/schema/squares.json` (and
  `goal` from `TableSchema`) — one source of truth for the target.
- `validate-data` checks the file: `start_date` must be `YYYY-MM-DD`, `target_squares` a whole
  number. The file is optional; a missing one reads as no start date and no target.

**Sync**
- The queue gains a second operation shape, `DocChange` (`op: 'set'`, `doc: 'project'`), carrying
  only the keys that changed — field-level, like row edits, so a start-date edit on one device and
  a target edit on another both survive. Successive project edits collapse into one. `Change` is now
  `RowChange | DocChange`; queues already in IndexedDB are row operations and read unchanged.
- `syncChanges` replays project edits onto the freshly read `project.json` in the same retry loop
  and commits it in the same single commit when it changed, creating it if the branch has none.
  Commit subject: "Update project settings".

**App**
- Settings → Project still shows and edits both values, but Save now queues a change (shown on the
  Pending changes screen) instead of writing to the device. Read-only without a token.
- Progress reads both from `state.project`, the queue-replayed read model, so a saved but unsynced
  target is already the one drawn.
- `Prefs` drops `projectStartDate` and `squaresGoal`; values previously set on a device are not
  migrated and fall away on the next save. See
  [ADR 0028](adr/0028-project-settings-as-a-synced-json-document.md), superseding
  [ADR 0017](adr/0017-device-local-goal-override.md).

## 2026-10-16 — v0.1.25, "Identical squares" only when there are some

**App**
- The Progress screen's Identical squares card now appears only when duplicates exist, like the
  "Missing …" cards, instead of always showing with a "None" line.

## 2026-10-16 — v0.1.24, "Identical squares" on Progress

**App**
- New **Identical squares** card on the Progress screen: groups of squares with the same design,
  main colour and set of extra colours. Every status is compared, so a `planned` or `in progress`
  square that repeats one already made shows up before it is crocheted. Squares missing a design or
  main colour are skipped — they are incomplete, and the "Missing …" cards already list them.
  Construction is not part of the comparison. Always shown, saying "None" when there are no
  duplicates. Derived at read time by `identicalSquares` in `core/schema/relations.ts`.

## 2026-10-16 — v0.1.23, squares and colours on each design

**App**
- A design's detail view now lists every square made from it, grouped by colour combination (main
  colour, then any extras), with the colour glyph, a square count and a link to each square. A
  square with no colours on file is still listed, so the total always matches the design's square
  count. Derived at read time by `designCombinations` in `core/schema/relations.ts` — no new data.
- The grouping and the card are now shared with the yarn view's combinations
  (`ColourCombinationCard` in `ui/`), and `YarnCombination` is renamed `ColourCombination` now that
  it is not yarn-specific.

## 2026-10-16 — v0.1.22, colour combinations on each yarn

**App**
- A yarn's detail view now lists the colour combinations it has gone into, in two cards: **Used as
  main** (grouped by which extras went with it, or "on its own") and **Used as extra** (grouped by
  the main colour and any other extras). Each row draws the square's colour glyph, counts the
  squares and links to each one. No new columns: `yarnCombinations` in `core/schema/relations.ts`
  derives it from `squares.main_yarn`/`extra_yarns` at read time, the same rule as the usage counts
  ([ADR 0022](adr/0022-computed-counts-and-a-recordlist-escape-hatch.md)). Extras are compared as a
  set, so `Y2;Y3` and `Y3;Y2` are one combination.
- New `TABLE_DETAIL_EXTRAS` in `App.tsx` and an `extra` slot on `RecordDetail`: the detail-view
  counterpart of `TABLE_LIST_OVERRIDES`, but additive — the schema-driven fields stay as they are.

## 2026-09-29 — v0.1.21, "too low" flag on yarns

**Data**
- New `yarns.is_too_low` column (bool, `no` on every existing row): too little is left to count on
  as main for another pair of squares. Adding it was a CSV column plus a schema entry — the edit form, list filter
  and data-contract check all come from the schema, which is the point of keeping the schema as data.

**App**
- Yarns list: a too-low yarn shows `∅` on the end of the skein-count badge, right after the `◖`
  partial-skein marker — the same one-badge stash shorthand, so it needs no extra row to skim. The
  one line of render code is the only non-schema change. It deliberately leaves `isYarnActive`
  alone: a low yarn is still on hand.

## 2026-09-17 — v0.1.20, Works with no internet

**App**
- grannydb now **opens and works offline**, which is the difference between crocheting on a plane
  with the app and crocheting on a plane with a notebook. Two mechanisms, deliberately separate: a
  service worker precaches the app shell so the page loads, and the last dataset read on the device
  is saved so there is something to show. Neither one touches what the other is responsible for.
- The load falls back to that saved snapshot when every read path throws. Before, no signal meant no
  data at all — all three read paths need the network, and the authenticated one needs it twice
  (the blob cache is keyed by a commit sha you can only learn from a request), so `reload()` ended
  in `phase: 'error'` and every screen, being built from `snapshot.schemas`, collapsed to one error
  line. The edits already queued on the phone were safe on disk with nothing to render them. The
  cache is keyed by `{owner}/{repo}/{branch}/{dataDir}`, so a scratch branch cannot serve you
  `main`'s rows, and what comes back out is shape-checked rather than trusted, since some older
  build wrote it. A stale base is safe to draw because it is only ever a base: screens replay the
  queue over it, and a sync re-reads the repo fresh before committing, so nothing derived from it
  reaches GitHub. See [ADR 0026](adr/0026-last-known-good-snapshot-for-offline-reads.md).
- Staleness is visible rather than implied: a line above the nav ("Offline — showing the copy
  saved on this device, 3 hours ago"), a `cache` entry in Settings → Read from, and a new "Data as
  of" row built from `fetchedAt` — a field every snapshot has carried and nothing read until now.
- The app is **installable** — a web manifest and icons, so it lives on the home screen rather
  than in a tab you have to remember not to close. The icons are generated by `npm run build-icons`
  (zero dependencies: a granny square is concentric bands of colour, and Node already has zlib)
  with the output committed, rather than regenerated on every deploy.
- The service worker is hand-written, about seventy lines, instead of `vite-plugin-pwa`. It caches
  the document and the hashed JS/CSS and nothing else — cross-origin requests are passed through
  untouched, so no authenticated GitHub response can land in a cache on an origin shared with every
  other page under the same github.io user, and `data/bundle.json` is left out so there are not two
  competing answers to "how old is this". It does not take over on its own either: a new build
  surfaces as a "A newer version is ready" bar, because swapping the running app out mid-edit is
  worse than being an hour behind. See
  [ADR 0027](adr/0027-hand-written-service-worker-and-install.md).
- When the device comes back online the app **re-reads**, and only re-reads — guarded to the case
  where what is on screen came from the cache. Syncing stays a button you press; the reasoning in
  the sync engine doc is unchanged, and the asymmetry is the argument: a read behind your back is
  invisible and reversible, a commit to your repo is neither.
- A failed connection is now `NetworkError` rather than a bare `TypeError: Failed to fetch`
  propagating untyped, so the sync screen says you appear to be offline instead of showing a
  browser's internal wording. An `AbortError` passes through untouched — a cancelled request is
  deliberate, not a flat tyre.
- Tests cover both halves: the load falling back to the saved copy when every read path throws, and
  the worker itself run in a fake worker global — including that a cross-origin request is never
  intercepted, which is prose everywhere else and is the one property worth having enforced.
- Settings → "Reload from GitHub" now does what its label always claimed. It said it cleared the
  cached copy of the repo on this device; it called `reload()`, which cleared nothing. It now
  forgets the saved snapshot first.

**Docs**
- [ADR 0026](adr/0026-last-known-good-snapshot-for-offline-reads.md) on the snapshot cache (and why
  not service-worker-cached API responses, a precached bundle, or the existing blob cache), and
  [ADR 0027](adr/0027-hand-written-service-worker-and-install.md) on the hand-written worker and
  what it is allowed to cache.
- [Storage layer](03-storage-layer.md) now contrasts the two caches directly — one keyed by sha
  and never stale but unreachable without the network, one keyed by data location and always
  available — and the read-paths table gains the fallback. [Operations](06-operations.md) covers
  the new build outputs, the production-only worker, and the iOS caveat that an installed web app
  has its own
  storage: the token has to be pasted again inside it, and its queue is a different queue.
- [Overview](01-overview.md) drops "offline install (PWA)" from what v1 does not do.

## 2026-09-17 — v0.1.19, By status as one bar drawn to the goal

**App**
- Progress screen: "By status" is now a single part-to-whole bar measured against the **goal**, not
  against the squares made so far. The full width is all 400; each status is a segment, ordered
  most-advanced first (blocked → planned) so the coloured part grows from the left; and what is left
  over is the blanket that doesn't exist yet, in grey, labelled "to go". The old card drew one bar per
  status scaled against the *largest* status, which answered "how many are blocked" but not "how much
  of the blanket is that" — and scaling to the goal is what lets one picture carry composition and
  progress at once, instead of a bar that is always exactly full. With no goal set it falls back to
  the squares recorded.
- Segments take their colour from the **status badge colours the Squares list already uses** — cyan
  for blocked, green for done — rather than a new chart scale, so a status is one colour wherever it
  is drawn and the list keeps the reading it has always had. The one mapping now lives in
  `ui/status.ts` (`statusTone` for the badge, `statusMark` for a chart mark; solid `--color-status-*`
  fills in `styles.css`, light and dark). "In progress" is a yellow on the chart rather than the
  badge's amber: in a bar it lands next to "planned" and the two ambers were within ΔE 7 under normal
  vision — a pair you cannot separate at the one place they touch. See
  [ADR 0025](adr/0025-one-status-one-colour-and-a-bar-drawn-to-the-goal.md).
- Each segment is labelled above with its status and count. At the goal's scale a status is a narrow
  slice, so the name stacks over the count when the two don't fit side by side, and every segment uses
  the same form so names sit on one line and numbers on the next. A segment too thin even for its
  number keeps its hover tooltip. Labels are never clipped or truncated; the card measures the bar
  (`useMeasuredWidth` in `features/stats/StatsPage.tsx`) rather than estimating, because an estimate
  is wrong in both directions — assume a narrow screen and a 390px phone loses labels it had room for,
  assume a wide one and a 320px phone clips them.
- The card is now expandable, like "By colour" and "By source". Collapsed (the default) is the bar
  alone; expanding adds the old bar-per-status list underneath, for the one comparison a stacked bar
  is bad at — reading two middling segments against each other. Both views take the same colours.

**Docs**
- [ADR 0025](adr/0025-one-status-one-colour-and-a-bar-drawn-to-the-goal.md) records both decisions —
  reusing the badge colours rather than building a scale for the chart (including the ordinal ramp
  that was built and rejected), and drawing the bar to the goal rather than to the pile.
- [App architecture](05-app-architecture.md) states where a chart's colours come from, so the next one
  starts from that rather than from whichever palette is nearest.

## 2026-08-27 — v0.1.18, searchable filters for high-option fields

**App**
- `RecordList`'s filter panel: a filter with more than 8 options (a square's Design or Main colour —
  easily a hundred-plus) now renders as a search box instead of a flat row of pills. Empty, it shows
  only what is already selected, not every option the filter has; typing narrows to matches. Same
  "type to narrow, tap to toggle" pattern `RefListInput` already uses for a `ref` field's multi-select
  (a square's extra colours), so the app now has one search-and-select behaviour instead of two. A
  filter at or under 8 options (Status, Construction, Source) is unaffected — every option still fits
  as a glance-able row. New `SearchableFilterPills` in `ui/RecordList.tsx`. Closes issue #4.

**Docs**
- [App architecture](05-app-architecture.md) documents the search-box filter and its threshold
  alongside the rest of the filter-panel description.

## 2026-08-27 — v0.1.17, a donut chart for By source

**App**
- Progress screen: expanding "By source" (its "Show all" toggle) no longer switches to a
  bar-per-source view — that turned out to read as more detailed without being more useful. It now
  keeps the same collapsed row list and adds a donut chart of each source's share of squares above
  it, plus a matching colour dot and percentage on each row so the chart and the list read as one
  system. The donut only renders once there are 3+ sources with squares — below that the two counts
  on the rows already tell the whole story, and a 1–2-slice pie adds nothing a stat couldn't. The
  collapsed view (the card's default) is untouched.
- New `DonutChart` (`ui/components.tsx`): an SVG stroke-dasharray ring, not `ColourGlyph`'s clip-path
  wedges — a chart needs independently-hoverable segments (each carries its own tooltip), where a
  colour glyph only ever needs a rough visual split. Capped at 5 slices, matching a new fixed
  5-colour categorical palette (`--color-chart-1`..`5` in `styles.css`, light and dark); anything past
  the cap folds into one muted "Other" slice rather than cycling past the palette. Colours were
  chosen and order-checked with the project's data-viz colourblind-safety validator against this
  app's own card surface, not a generic default.

## 2026-08-27 — v0.1.16, design source and construction on a square's page

**App**
- `FieldDef` gains an optional `"detailFields"`, `ref`-only: field keys on the *referenced* row shown
  as a small muted annotation line under the chip, but only on the record detail page. `squares.json`
  sets it on `design_id` to `["source", "construction_type"]`, so a square's page shows which book and
  which construction its design uses at a glance, without a tap through to the design. Resolved with
  `refDisplayLabel`, the same label a filter or sort uses — a nested `ref` (the design's `source`)
  reads as a name, not a row id. New `RefDetailFields` in `ui/fields.tsx`; nothing renders when the
  referenced row is missing or every named field is blank.

**Docs**
- [Data model](02-data-model.md) documents `detailFields` alongside the rest of the `ref` field knobs.

## 2026-08-22 — v0.1.15, speckled yarn pattern

**App**
- `yarns.json` gains an optional `pattern` field (`solid` / `print` / `speckled`), named by a new
  table-level `patternField` (parallel to `swatchField`) so every place that already reads a row's
  swatch colour now reads its pattern alongside it: `Swatch`, `ColourGlyph`, ref chips, the ref-picker
  dropdown and multi-select chips, and the yarn's own "Colour" field on its detail page.
- `speckled` fills a colourway with its first colour as a base and scatters the rest across it as
  small repeating dot clusters (`speckleStyle`, `ui/components.tsx`), distinct from the existing
  `print` stripes (ADR 0021) — for a yarn that is mostly one colour with a few flecked accents rather
  than genuinely alternating shades. Blank `pattern` keeps the old behaviour: `solid` for one colour,
  `print` for more than one, so no existing data needed to change to keep rendering the same way. See
  [ADR 0024](adr/0024-speckled-yarn-pattern.md).
- `ColorListInput` (the `hex` field's editor) gained ▲/▼ buttons per colour row, so the colour order —
  which now matters for picking a speckled yarn's base shade — can be rearranged without deleting and
  re-adding colours.
- `FieldDisplayProps`/`FieldInputProps` (`ui/fields.tsx`) gained optional `row`/`schema`, so the
  `colorlist` renderer can look up a sibling `pattern` column on the same row; every other field type
  ignores the two new props.
- `data/yarns.csv` migrated: every yarn with exactly one recorded hex got `pattern: solid`, every yarn
  with more than one got `pattern: print` — an explicit record of the previously-implicit default.

**Docs**
- [Data model](02-data-model.md) documents the `pattern` column and `patternField`, and splits the
  `colorlist` section into "how many colours" (ADR 0019) and "how they're drawn" (ADR 0021/0024).
- New [ADR 0024](adr/0024-speckled-yarn-pattern.md): a `pattern` field over inferring the pattern from
  colour count, and tiled repeating `radial-gradient` layers over an SVG or generated-texture overlay
  for drawing speckles.

## 2026-08-20 — v0.1.14, multi-select filters, a leaner Squares tab, and a reshuffled Progress screen

**App**
- `RecordList`'s filter panel now renders each filter as toggleable pills instead of a `<select>`.
  Plain fields (e.g. Product line) are checkboxes — any number selected at once, OR'd together — since
  "this colour or that one" is a meaningful combination. A `"filterMode": "min"` threshold field (e.g.
  Yarns' Skeins left) stays radios, one at a time, because thresholds already nest and combining two
  wouldn't mean anything beyond the lower one. `ListPrefs.filters` (`core/prefs`) changes shape from
  `Record<string, string>` to `Record<string, string[]>` to hold a selection instead of one value; an
  existing device's saved single-value filters are read once and converted to one-item arrays on load.
- The search box, the Sort button and the Filter button now share one row instead of search sitting on
  its own row above them, so the list starts higher on the screen.
- Squares list: the "Squares finished" progress bar and its construction/imbalance/gap badges are
  gone — that summary already has a dedicated home on the Progress screen, so showing it twice was
  redundant. `squareConstructionInsights` (`core/schema/relations.ts`) now backs only the Progress
  screen.
- Progress screen reordered: "By status" now leads, immediately followed by the four stat tiles
  (Finished/Blocked/Pace/At this rate) that used to sit above it. The colour and design breakdowns
  ("Finished, by main colour", "By colour", "By design") move to the bottom of the page instead of
  sitting in the middle. "Colour imbalance by construction", "Missing main colour" and "Missing design"
  now render only when they have something to show, instead of a card with a "Nothing recorded"/"None
  — nice" placeholder.
- New "By source" card on the Progress screen: for each source, squares made from it and how many of
  its designs have at least one square — two numbers per source rather than one, since a source used
  for one design ten times and a source with ten designs used once would otherwise tally identically.
  Collapsed (its default), it drops the bars and shows just the source name and the two counts.

**Docs**
- [App architecture](05-app-architecture.md) updates the `RecordList` description for the combined
  search/sort/filter row, the pill-based multi/single-select filters, and `squareConstructionInsights`
  now backing only the Progress screen.

## 2026-08-20 — v0.1.13, floated badge rows, construction on lists, and a person-editable multi-key sort

**App**
- New `BadgeStack` (`ui/components.tsx`): rows of badges floated to one side of a list row, so a long
  title or subtitle wraps under them instead of being truncated to make room. Adopted by every list row
  renderer (`YarnsPage`, `SquaresPage`, `DesignsPage`, `RecordList`'s generic `DefaultRow`). `Swatch`
  and `ColourGlyph` gain an optional `className` so they can be floated too.
- Yarns list: a partial skein is now shown as a `◖` on the end of the skein-count badge instead of its
  own separate "Partial" badge, and the skein/partial badge sits on its own row above the main/extra
  usage badges (previously all four badges competed for one row).
- Squares and Designs lists: construction type (`solid`/`holey`) now shows as a badge on its own row,
  under the status badge (Squares) or the square-count badge (Designs) — reads the *effective* value
  for squares, same as everywhere else `construction_type` is inherited from a design. See
  [ADR 0016](adr/0016-field-level-inherited-values.md).
- New `squareConstructionInsights` (`core/schema/relations.ts`): finished-squares-by-construction,
  which main colours are imbalanced across constructions, and which squares are missing a main colour
  or a design — one aggregation pass over `squares`, shared by the Squares list's progress header and
  the Progress screen. The progress header now shows these counts under the finished/goal bar; the
  missing-colour and missing-design counts only appear when they are non-zero.
- Progress screen: "Finished, by main colour", "By colour" and "By design" are now collapsible, and
  start collapsed. Collapsed, the two colour tallies show just a swatch and a count per colour (no
  name), gapped out in a row; the design tally shows only designs with more than one square, as
  `"Name (n)"` comma-separated. `StatsPage` now gets its construction/imbalance/missing-gap numbers
  from `squareConstructionInsights` instead of its own copy of that aggregation.
- `RecordList`'s sort control is now a person-editable, priority-ordered list of sort keys (any number,
  reorderable, each with its own direction) instead of one field plus a direction toggle. `thenBy` still
  seeds the initial list a table's `defaultSort` opens with, but no longer gates a runtime tie-break —
  see [ADR 0023](adr/0023-priority-ordered-multi-key-sort.md), which supersedes that part of
  [ADR 0020](adr/0020-default-sort-secondary-key.md). `ListPrefs.sortKey`/`sortDir` (`core/prefs`)
  become `sorts: SortRule[]`; an existing device's saved single-key sort is read once and converted on
  load, so this does not reset anyone's remembered sort.

**Docs**
- [Data model](02-data-model.md) corrects the `defaultSort`/`thenBy` paragraph to describe seeding a
  person-editable list rather than a gated tie-break. [App architecture](05-app-architecture.md)
  documents the sort panel, `BadgeStack`, and `squareConstructionInsights`. [ADR 0020](adr/0020-default-sort-secondary-key.md)
  is marked superseded on the one point ADR 0023 replaces; its history otherwise stands.

## 2026-08-19 — v0.1.12, active yarn, and squares-used counts for yarns and designs

**App**
- New `core/schema/relations.ts`: `isYarnActive` (a yarn with stash left, or cited by at least one
  square, either signal), `yarnUsageCounts` (squares-as-main / squares-as-extra per yarn), and
  `designSquareCounts` (squares per design) — all computed by scanning `squares` at read time, not
  stored as columns. See [ADR 0022](adr/0022-computed-counts-and-a-recordlist-escape-hatch.md).
- `RecordList` (`ui/RecordList.tsx`) gains `extraSortOptions`/`extraFilters` props, alongside the
  schema-derived sort options and filter dropdowns it already builds, for a value with no field to
  scan. `YarnsPage` now shows and can sort by each yarn's main/extra square counts, and can filter to
  active/inactive yarns. `DesignsPage` is a new file (Designs previously used the generic `RecordList`
  unmodified) that shows and can sort by each design's square count.

**Docs**
- [Data model](02-data-model.md) documents the derived-properties pattern under "Three modelling
  decisions worth explaining." [App architecture](05-app-architecture.md) documents the new
  `RecordList` props and `designs`' addition to `TABLE_LIST_OVERRIDES`.

## 2026-08-19 — v0.1.11, one way to draw a colourway: stripes, clipped to its shape

**App**
- A multi-colour (`colorlist`) yarn is now drawn the same way everywhere: equal parallel stripes, in
  cell order, filling whatever shape holds that yarn. `Swatch` (`ui/components.tsx`) stripes its whole
  circle instead of filling with the first hex and scattering the rest as up to four dots — so no
  colour is dropped from a five-or-more-colour colourway, and none is treated as primary. `ColourGlyph`
  keeps one pie wedge per extra yarn but fills each wedge with that yarn's stripes, via a `clip-path`
  sector (`sectorClipPath`) rather than subdividing the wedge into narrower `conic-gradient` wedges —
  a wedge now means "a separate yarn" and nothing else. `wedgeBackground` is gone; `stripeBackground`
  is the single renderer for a list of colours. See
  [ADR 0021](adr/0021-colourway-as-stripes-clipped-to-its-shape.md).

## 2026-08-19 — v0.1.10, square colour glyph shows every stripe

**App**
- `ColourGlyph` (`ui/components.tsx`) now draws every colour in a multi-colour (`colorlist`) yarn,
  instead of only the first hex. The outer square (main yarn) splits into equal-width linear stripes,
  one per colour. The inner circle keeps its per-extra-yarn `conic-gradient` pie wedge (introduced in
  v0.1.8, one wedge per yarn in `extra_yarns` order) but now subdivides a wedge further, into equal
  radial stripes, when that yarn itself has more than one colour — so a variegated extra yarn's colours
  stay confined to its own wedge rather than merging with its neighbours'. Corrects the "first colour
  only" simplification [ADR 0019](adr/0019-multiple-colours-per-yarn.md) originally chose for this
  glyph, which read as a bug once a variegated yarn showed as a plain solid square or wedge.

## 2026-08-19 — v0.1.9, multi-colour yarns, RGB input, square list colour text, colour+construction sort

**Data**
- `yarns.json`'s `hex` field changes type from `color` to `colorlist` — a yarn can now hold more than
  one hex value (`;`-joined in the one cell, same pattern `extra_yarns` uses for a list of refs), for a
  variegated or self-striping colourway. A single hex value is already a valid one-item `colorlist`, so
  no data migration. See [ADR 0019](adr/0019-multiple-colours-per-yarn.md).
- `squares.json` gains `"defaultSort": { "key": "main_yarn", "thenBy": "construction_type" }` and marks
  `design_id`, `construction_type`, and `main_yarn` `"sortable": true` — the Squares list now offers
  Design, Construction, and Main colour as sort options alongside the existing ID and Date, and opens
  grouped by colour, then by construction within a colour, instead of by id. See
  [ADR 0020](adr/0020-default-sort-secondary-key.md).

**App**
- `core/schema` gains a `colorlist` field type: `validateValue` checks every `;`-separated hex
  individually; `ui/fields.tsx` gets a `ColorListInput` (one colour row per hex, "+" beside the first
  to add another, "−" on every added row to remove it) and a `Display` reusing the updated `Swatch`.
  `Swatch` (`ui/components.tsx`) now splits its `hex` prop on `;`: the first colour fills the swatch,
  up to four more show as small dots inside it — every existing caller (`RefChip`, the ref-picker
  dropdown, `RecordList`'s default row, the Yarns list) picks this up automatically since `swatchField`
  still just names one column. `ColourGlyph` (the square list's colour glyph) takes only a multi-colour
  yarn's first hex, to avoid nesting wedges of dots inside wedges.
- Every colour field — `color` and the new `colorlist` — gains RGB number inputs alongside the native
  picker and hex text box, all views of the same hex value (`ColorPickerRow` in `ui/fields.tsx`):
  editing R/G/B recomputes the hex and writes that back, since hex is still the only thing actually
  stored.
- Squares list row: the first line is now `[id] • [main colour]/[extra colours]` (colour names in a
  smaller, unbolded weight than the id), the same main-then-extras order the colour glyph already draws
  in, next to it.
- `RecordList`'s sort machinery (`compareValues`/`sortRows`) now takes a primary and optional secondary
  `SortSpec` instead of three loose sort parameters, and resolves `effectiveValue()` for a sort field
  with `inheritFrom` instead of its raw stored cell — sorting by Construction previously would have
  sorted every square that inherits it from its design as an empty string. Updates
  [ADR 0016](adr/0016-field-level-inherited-values.md)'s Consequences, which flagged the filter-side
  version of the same gap in the previous entry.

**Tests**
- `schema.test.ts`: `colorlist` validation (every hex in the cell checked, not just the first); a
  `defaultSort.thenBy` naming a sortable field is accepted, one naming a non-sortable field is rejected.
- New `ui/__tests__/RecordList.sort.test.ts`: `sortRows` resolves a `ref` sort field to the referenced
  row's title, resolves an `inheritFrom` field to its effective value rather than the blank stored
  cell, and breaks a primary-sort tie using a secondary `SortSpec`.

## 2026-08-19 — v0.1.8, data-gap stats, full inline quick-create, square colour/status glyphs, sorting

**Data**
- `squares.json`'s `date` field gains `"sortable": true` — squares can now be sorted oldest/newest
  first, not just by id.
- `yarns.json` gains `"defaultSort": { "key": "title" }`, so the Yarns list opens sorted by effective
  display name (own value, or the `{product_id} ({name})` fallback when blank — the existing built-in
  `title` sort every table already gets for free) instead of by id. Sorting by the raw `display_name`
  column was considered and rejected: roughly 100 of the current 130 yarn rows have it blank, and a
  raw-field sort would cluster all of them together, out of alphabetical order, ahead of the ~30 named
  ones — the `title` sort already handles the fallback correctly per row.

**App**
- Stats screen: a new "Missing main colour" / "Missing design" pair of cards at the bottom, listing
  (across every status, not just finished) any square whose `main_yarn` or `design_id` is blank, each
  row linking straight to that square. Both fields are what every colour/construction tally on the
  page keys off, so a square missing one does not show up as a visible zero anywhere — it just quietly
  drops out of every count, which is exactly what made "Colour imbalance by construction" go quiet
  instead of flagging a real gap for square `S007`. This card makes the gap something to click and fix
  instead of a mystery to debug from the other cards' totals.
- `QuickCreate` in `ui/fields.tsx` is no longer title-only: it now opens a full inline form over every
  field on the target table (reusing the same `fieldRenderers` the main record form uses), and a `ref`
  field inside it that is itself `quickCreate` (`designs.source`) gets its own nested "+ New", one
  level deep. Adding a square for a not-yet-filed design, and giving that design a not-yet-filed
  source, is now one form, not three screens. `RecordForm`'s referential-id lookup moved to a shared
  `useRefIds()` in `app/hooks.ts` so both callers validate `ref` fields the same way instead of each
  computing it separately. See [ADR 0018](adr/0018-full-inline-quick-create.md); updates
  [ADR 0010](adr/0010-quick-create-instead-of-folding-designs.md) and
  [ADR 0012](adr/0012-hidden-tables-for-lookup-only-data.md), which described the title-only version.
- `Badge` (`ui/components.tsx`) gains `danger` and `success` tones alongside the existing
  `neutral`/`accent`/`warn`, plus dark-mode colours for all of them (`warn` previously had none). The
  squares list's status badge now uses a distinct tone per status — `planned` orange, `in progress`
  amber, `done` green, `blocked` cyan — rather than collapsing `done`/`blocked` onto the same tone and
  `planned` onto plain grey.
- New `ColourGlyph` component (`ui/components.tsx`): a square's row in the squares list now shows its
  main colour as a filled square with a smaller circle inside for its extra colours, split into
  equal pie wedges (a `conic-gradient`) when there is more than one, rather than a stack of overlapping
  circles. Replaces the `-space-x-1.5` overlapping-`Swatch` layout in `SquareRow`.

## 2026-08-19 — v0.1.7, verbose commit bodies, construction filter, construction stats, goal override

**Data**
- `squares.json`'s `construction_type` gains `"filter": true` — squares can now be filtered by
  construction the same way designs already could.

**App**
- `Prefs` (`core/prefs`) gains `squaresGoal: number | null`, a device-local override for
  `squares.json`'s `"goal": 400`, `null` meaning "use the schema's." New `effectiveGoal(schema,
  prefs)` resolves it; the Progress header (`SquaresPage.tsx`) and Stats screen both call it instead
  of reading `schema.goal` directly. Settings → Project gains a "Target squares" field next to
  "Start date," sharing one Save button. Resolves
  [issue #1](https://github.com/anhtr/grannydb/issues/1). See
  [ADR 0017](adr/0017-device-local-goal-override.md).
- `commitMessage()` (`core/store/message.ts`) now spells out, per row, which fields a `save` line
  actually changed and what they became (`- save squares/S041 — Status: done, Main colour: Y004`),
  using each field's label and its `Change.values` entry (already a diff — see
  [sync-engine](04-sync-engine.md#partial-values-is-load-bearing)), with `(blank)` standing in for an
  empty string. Previously the body only named the row (`- save squares/S041`), which meant `git log`
  alone could not answer "what actually changed" without a diff. `delete` lines are unchanged.
- `RecordList`'s filter descriptors (`ui/RecordList.tsx`) now call `effectiveValue()` for any field
  with `inheritFrom`, so filtering matches what the field *resolves to* rather than its raw stored
  cell — a square that leaves `construction_type` blank and inherits it from its design is now found
  by the Construction filter, not just squares that explicitly override it. This was the one thing
  [ADR 0016](adr/0016-field-level-inherited-values.md) deliberately left undone when `inheritFrom`
  shipped; see its updated "Consequences".
- Stats screen: two new breakdowns, both counting only finished (`done`/`blocked`) squares by their
  *effective* construction type (own value, or the design's when blank — same `effectiveValue()` hop).
  "Finished, by construction" is a tally card like the existing status/colour/design ones. "Colour
  imbalance by construction" lists main colours whose finished-square count differs across
  construction types — e.g. a colour made in 10 solid squares but only 6 holey ones shows "4 short in
  holey" — comparing every construction the schema defines (`squares.json`'s `construction_type`
  options), not just ones seen in the data, so a colour entirely missing from one construction still
  shows the full gap instead of being silently skipped.
- `effectiveValue()` (`core/schema/search.ts`) now trims both the row's own value and the value found
  via `inheritFrom` before returning them. `validateValue`'s enum check already trims before comparing
  to `options`, so a hand-edited cell like `"solid "` passes validation — but without trimming here
  too, that same value fails every exact-match comparison against the clean option string downstream,
  which made a colour with such a cell vanish from "Colour imbalance by construction" entirely (every
  deficit computed to zero) rather than showing the gap it should have.

**Tests**
- `queue.test.ts`: `commitMessage` includes field labels and values in the body, and omits the id
  field (already implied by the `table/rowId` address on the line).

## 2026-08-18 — v0.1.6, construction type with field-level inheritance

**Data**
- `FieldDef` gains `inheritFrom: { via, throughField }` — same via/throughField hop shape
  `derivedFilters` uses, but resolved against the field's own value: blank means "read `throughField`
  off the row `via` points at." `buildSchemaSet` validates both ends exist, the same way it already
  does for `derivedFilters`. See [ADR 0016](adr/0016-field-level-inherited-values.md).
- New `construction_type` field (`solid` / `holey`) on both `designs.json` and `squares.json`.
  `squares.construction_type` sets `"inheritFrom": { "via": "design_id", "throughField":
  "construction_type" }`: a square leaves it blank to use its design's value, or sets it to override
  just that square. Both CSVs gain the column, blank for every existing row — additive, per the schema
  evolution policy.

**App**
- `effectiveValue()` (`core/schema/search.ts`) resolves a field's own value or, when blank, its
  inherited one. `RecordDetail` shows the resolved value with a "(from design)" note when it came from
  the hop; `RecordForm` shows the same resolution live under a blank input, read off the current draft
  so switching designs before saving updates the hint.

**Tests**
- `schema.test.ts`: parsing `inheritFrom` and rejecting a `via` that isn't a `ref` field or a
  `throughField` missing on the target table, mirroring the existing `derivedFilters` cases.
- `search.test.ts`: `effectiveValue` — own value wins when set, falls back through the hop when blank,
  stays blank (not falsely "inherited") when the hop also resolves to blank or `via` itself is empty.

## 2026-08-18 — v0.1.5, yarn stash filters/sort, remembered list state, print colourway

**Data**
- `FieldDef` gains `filterMode` (`"min"` on a `"filter": true` number field offers "N or more"
  thresholds instead of an exact-value dropdown). `TableSchema` gains `defaultSort` (`{ key,
  direction? }`, the sort a list opens with on a device before the person picks their own; `key` must
  be `"id"`, `"title"`, or a field marked `"sortable": true`, checked by `buildSchemaSet` the same way
  `idField`/`titleField` are).
- `yarns.json`: `name` (Colourway) and `skeins` (Skeins left) are now `"sortable": true`; `skeins`
  gains `"filter": true, "filterMode": "min"` so the Yarns list can answer "what do I have at least 2
  of" and "what am I out of" without a dropdown of every exact count on file. `designs.json` sets
  `"defaultSort": { "key": "source" }` — the Designs list now opens grouped by source, since "everything
  from this book" is the more common way to want to see it, instead of by id.
- `yarns.csv` gains the 30 colourways of Hobbii Friends Cotton 8/4 **Print** (a distinct product line
  from the 100 solid Cotton 8/4 shades already on file, with its own, overlapping shade numbering —
  `product_id` "01" exists in both lines). `display_name` is set explicitly for each
  (`"P01 (Summer Sunrise)"`, the `P` distinguishing a print shade number from a solid one) rather than
  left to `titleFallback` as the solid line's rows are, precisely because the two lines' numbers
  collide. `hex` and `skeins` are left blank/zero for the owner to fill in by hand, same reasoning as
  the original seed: no reliable source gives a single representative swatch colour for a
  multi-coloured print, and a guessed one would be actively misleading.

**App**
- `RecordList` (`ui/RecordList.tsx`): filter dropdowns now match through a per-descriptor `matches`
  function instead of bare equality, so a `"min"` field can filter by threshold instead of exact value.
  Sort gains an ascending/descending toggle, and every sort — built-in or field-based — now breaks ties
  by title then id (previously ties fell back to whatever order the rows already happened to be in,
  which was id order; a table sorted by something other than id, like Designs by source, wants its ties
  broken by name, not silently by id). The built-in "sort by title" key changed from `"name"` to
  `"title"`: a table can now mark a field literally named `name` `"sortable"` (`yarns.name`, the
  colourway) without colliding with the built-in title sort. A list opens on its schema's
  `defaultSort`, or id, until the person picks a sort/filter of their own — from then on their choice
  is remembered per table in `Prefs.lists` (new `ListPrefs` in `core/prefs`) and restored next visit,
  device-local like the rest of `core/prefs`. `App.tsx` now mounts the generic list with `key={table}`
  so switching tables always gets a fresh instance — needed for a freshly-opened table to actually pick
  up its own remembered/default state instead of inheriting whatever the previously-viewed table's
  `RecordList` instance still had in memory.
- `RefListInput` (`ui/fields.tsx`): with the search box empty, shows only already-selected chips —
  like a mail client's Bcc field — instead of the whole referenced table. Typing narrows the offered
  chips to matches, same as before; selected chips still stay visible regardless of the query. Needed
  once `extra_yarns` had 130 possible colours to scroll past on a phone before typing a search. See the
  updated [ADR 0014](adr/0014-live-search-combobox-for-every-ref-field.md).
- New `YarnsPage` (`features/yarns/YarnsPage.tsx`), registered in `TABLE_LIST_OVERRIDES`: each row now
  shows a skeins-left badge and a "Partial" badge, which a generic row has no field type to render.

**Tests**
- `schema.test.ts`: parsing and validating `filterMode` (accepted values, rejects anything else) and
  `defaultSort` (accepts `"id"`/`"title"` unconditionally, accepts a `"sortable"` field, rejects one
  that is not).

## 2026-08-18 — v0.1.4, searchable ref pickers, resolved filters, derived filters, sort

**Data**
- `FieldDef` gains `searchFields` (`ref`/`reflist` only: which fields on the *referenced* row a live
  search matches — omit to search every field) and `sortable` (offer this field as a sort option in
  list views). `TableSchema` gains `searchFields` (which of the table's own fields its list search box
  matches — omit to search every field) and `derivedFilters` (filters computed by hopping through a
  `ref` field to a field on the table it points at, for filtering by something the table does not
  store directly). `buildSchemaSet` validates a `derivedFilters` entry's `via`/`throughField` the same
  way it already validates `refTable` — both ends have to exist once every schema is loaded. See
  [ADR 0014](adr/0014-live-search-combobox-for-every-ref-field.md) and
  [ADR 0015](adr/0015-derived-filters-instead-of-a-materialised-column.md).
- `designs.json` sets `"searchFields": ["name"]` (the Designs list search matches the design name, not
  the source it resolves through) and marks `source` `"sortable": true`. `squares.json`'s `design_id`
  sets `"searchFields": ["name", "source"]` (picking a design searches by book as well as by name) and
  the table gains a `derivedFilters` entry filtering squares by source, hopping `design_id` to the
  design's `source`.

**App**
- Every `ref`/`reflist` field is now a live-search combobox instead of a bare `<select>`/chip grid —
  practical once a table has more than a handful of rows, e.g. one design per square.
  `RefSelect`/`RefListInput` (`ui/fields.tsx`) become `RefSearchSelect` and a search-augmented
  `RefListInput`, both built on `matchesSearch`/`searchText` (new `core/schema/search.ts`):
  case-insensitive, matches any part of the text, `*`/`?` wildcards. `RefListInput` keeps already-
  selected chips visible regardless of the current search text.
- `RecordList` (`ui/RecordList.tsx`) resolves `ref`/`reflist` cells to their titles for search, filter
  option labels and sort, instead of matching/showing the raw stored id — a filter dropdown now reads
  "Granny Stripe" rather than "D03", and searching "granny stripe" finds a square by its design's name.
  Filter dropdowns are built from fields marked `"filter": true` plus the schema's `derivedFilters`.
  `DefaultRow`'s subtitle resolves the same way, so the Designs list now shows the source's name
  instead of its id.
- `RecordList` gains a sort control: id and title are always offered, plus any field marked
  `"sortable": true`, sorted by the field's resolved (title, for a `ref`) text.
- Progress screen's "Squares finished" count (`SquaresPage.tsx`) now counts `blocked` alongside `done`,
  matching the Progress screen's own "Finished" stat — it had regressed to `done`-only when `blocked`
  became a `status` value. The "in progress, by main colour" tally is now "Finished, by main colour":
  it counts `done`/`blocked` squares instead of `in progress` ones, consistent with `status`'s default
  of `done` and with every other "finished" number on the screen.

**Tests**
- `core/__tests__/search.test.ts`: `matchesSearch` (substring, case-insensitivity, wildcards, regex-
  unsafe input), `searchText` (ref resolution, key restriction, dangling references),
  `refDisplayLabel`, `derivedFilterField`/`derivedFilterValue`.
- `schema.test.ts`: parsing `searchFields`/`sortable`, and `buildSchemaSet` accepting a valid
  `derivedFilters` entry and rejecting a `via` that is not a `ref` field or a `throughField` that does
  not exist on the target table.

## 2026-08-18 — v0.1.3, sources table, yarn display names, blocked as a status

**Data**
- New `sources` table (`data/sources.csv`, `data/schema/sources.json`): `name`, `type`
  (`book`/`website`), `url`, `note`. `designs.source` is now a `ref` to it (with `quickCreate`)
  instead of retyped free text; the old `designs.source_url` is gone, since a source's URL now lives
  on the source once instead of per design. `sources` sets `"hideFromNav": true` — no tab of its own,
  reached by tapping the source chip on a design. See
  [ADR 0012](adr/0012-hidden-tables-for-lookup-only-data.md).
- `squares.status` gains `blocked` (the stage after `done`) and drops `frogged` (never actually used —
  a frogged square is deleted, not tracked). The old standalone `blocked` boolean field is removed;
  blocking is a status now, not an independent flag that could combine with any other status.
- `yarns.csv` gains `display_name` (the new `titleField` — your own nickname, shown as "colour"
  everywhere a yarn is referenced) and `partial_skein` (bool: at least one skein on hand is started).
  `yarns.json` sets `"titleFallback": "{product_id} ({name})"` so a blank `display_name` shows
  something legible rather than a bare id. See
  [ADR 0013](adr/0013-title-fallback-template.md).
- `yarns.csv` seeded with the 100 colourways of Hobbii Friends Cotton 8/4 (`product_id` = Hobbii's own
  shade number), `skeins: 0`, `hex` and `display_name` left blank for the owner to fill in by hand —
  no reliable public source gave per-shade hex values, and a guessed swatch colour would be actively
  misleading.

**App**
- New `core/prefs/` module: a device-local "project start date" (`YYYY-MM-DD`), same load/save-to-
  `localStorage` shape as `core/github/config.ts`. Set from a new "Project" section in Settings.
- Progress screen: the "Pace" window shrinks to however long the project has actually been running
  when that is less than the usual 4 weeks, instead of always dividing by 4 — otherwise a project in
  its second week reads as a quarter of its real pace. Falls back to the old fixed 4-week window when
  no start date is set. "Finished"/"Blocked" now read off `status` instead of the removed `blocked`
  field.
- `titleFor(schema, row)` (`core/schema/types.ts`) centralises "what to show for this row": `titleField`,
  else `titleFallback` with its `{key}`s filled in, else the row id. Every place that used to read
  `row[schema.titleField] || id` directly (`ui/fields.tsx`, `ui/RecordList.tsx`, `StatsPage.tsx`) now
  calls it, so `display_name`'s fallback is consistent everywhere instead of only where someone
  remembered to add it.
- `RefChip` (`ui/fields.tsx`) is now a link to the referenced record's detail page — the only way to
  reach a `hideFromNav` table's row short of typing the URL.

## 2026-08-18 — v0.1.2, quick-create designs from the square form

**Data**
- `ref` fields can set `"quickCreate": true` (`core/schema/types.ts`, parsed in `core/schema/load.ts`).
  `squares.design_id` now uses it, since most squares turn out to be a one-off design and a separate
  "new design" screen for each one was pure friction. See
  [ADR 0010](adr/0010-quick-create-instead-of-folding-designs.md).

**App**
- `RefSelect` (`ui/fields.tsx`) renders a "+ New &lt;thing&gt;" affordance under a `quickCreate` ref
  field. It creates a row in the target table with only its title set, via the same `appStore.save`
  a normal edit uses, then selects it — no navigation away from the form in progress.

**Fixed**
- Dev server: the `data/bundle.json` middleware in `vite.config.ts` matched the request path without
  the configured `base` (`/grannydb/`), so it never matched, `readFromBundle` silently fell through to
  fetching the *live* GitHub repo, and a local CSV/schema edit had no effect until pushed — despite
  the comment above the plugin claiming otherwise. Now matches `${base}data/bundle.json`.

**Data**
- `data/*.csv` cleared of the original demo/seed rows (already done on `main` in a prior commit;
  reconciled here rather than reintroduced).

**Tests**
- `app.render.test.tsx` now mounts against a small frozen fixture dataset
  (`src/core/__tests__/fixtures/data/`) instead of the real `data/*.csv`, which had started breaking
  the test purely by having its seed rows cleared — a change with nothing to do with whether the app
  still renders. `buildBundle` takes an optional `dataDir` so the test can point it at the fixture.
  See [ADR 0011](adr/0011-fixture-data-for-the-render-test.md).

## 2026-08-17 — v0.1.1, yarn product line and in-progress colour breakdown

**Data**
- `yarns.csv`: `brand` renamed to `product_line` (better matches what was actually being recorded,
  e.g. "Scheepjes Chunky Monkey"), and a new `product_id` column for the manufacturer's shade code.
  Schema and CSV renamed together since the data has not been deployed/synced by any client yet, so
  the usual [two-step rename](02-data-model.md#schema-evolution-policy) was not needed.

**App**
- Progress screen: new breakdown of squares currently `in progress`, tallied by main colour only
  (extra colours excluded), to answer "what am I holding right now" separately from the existing
  all-status, main-plus-extra colour reach tally.

## 2026-08-17 — v0.1.0, first build

The initial working app.

**Data**
- Three CSV tables in `data/`: `squares`, `yarns`, `designs`, with seed rows.
- Schemas in `data/schema/`, loaded at runtime and driving forms, lists, filters and validation.

**Core**
- Round-trip-safe CSV layer: real parser, deterministic minimal quoting, stable ordering, and
  preservation of columns and rows the app does not know about.
- Schema layer: loader with cross-table checks, field validation including referential integrity.
- GitHub storage: reads pinned to a commit sha, content-addressed blob cache, atomic multi-file
  commits via the Git Data API with fast-forward-only ref updates.
- Sync engine: durable field-level operation log in IndexedDB, replayed onto freshly fetched data,
  retrying on a moved branch.

**App**
- Squares list with search, filters, colour swatches and progress toward 400.
- Schema-driven detail and edit views for every table.
- Yarns and designs CRUD from the same generic components.
- Progress screen: counts, pace, breakdowns by status, colour and design.
- Settings: token entry with a permissions probe, data-location config, status.
- Sync screen: pending changes, one-tap push, per-change discard.
- Mobile-first shell: bottom nav, safe-area insets, 44px targets, dark mode.

**Pipeline**
- `scripts/build-data.ts` emits `data/bundle.json` and fails the build on invalid data.
- GitHub Actions: typecheck, test, validate, build, deploy to Pages on every push to `main`.

**Tests** (77)
- CSV round-tripping, unknown-column preservation, quoting, id generation.
- Queue collapsing rules, replay ordering, field-level merge.
- Schema loading and whole-dataset validation.
- The full commit protocol against a fake GitHub that enforces fast-forward-only ref updates,
  including replay after the branch moves mid-sync.
- One end-to-end mount of the app against the real data files.

**Fixed during the first verification pass**
- CSV delimiter is now pinned to `,` rather than auto-detected. Auto-detection guesses from
  character frequency, and `extra_yarns` is a semicolon-delimited list, so a file with enough
  multi-colour squares could have been parsed completely wrong. It also failed outright on a
  single-column file.
- `idb-keyval` touches `indexedDB` synchronously, so it throws before returning a promise when
  storage is unavailable and a trailing `.catch()` never attached. Both the blob cache and the
  change queue would have crashed the app at startup in private browsing. Now wrapped, and a failed
  queue write sets `queueDurable` false and warns on the sync screen instead of silently pretending
  edits are safe.

**Docs**
- `docs/` with six pages, nine ADRs, and this changelog.
