# ADR 0056 - The photo page is drawn from the layout the app reads

**Status:** accepted · 2026-12-14

## Context

The photo page is a printed sheet to lay each square on before photographing it: four markers that
let the app find the page ([ADR 0054](0054-the-photo-page-markers-are-found-by-hand-written-code.md)),
a frame to lay the square in, and patches to balance the colour from
([ADR 0055](0055-page-colour-correction-is-flat-field-and-a-grey-ramp.md)). The app reads the photo
by knowing where on the paper each of those is, to a fraction of a millimetre. So the drawing and
the reading have to agree, and keep agreeing after either is edited.

Three more facts shaped it. Squares are about 4 inches but not exactly: up to a quarter of an inch
either way, and not perfectly square. The person must be able to adjust the crop before saving. And
the page is printed on whatever printer is to hand, at home.

## Options

**A PDF drawn in a design tool and committed.** Easiest to make look good. The positions would then
exist twice, once in the drawing and once as numbers in the code, with nothing to say when they
part. Rejected: this is the drift [`CLAUDE.md`](../../CLAUDE.md) warns about for docs, in a place
where it would fail silently as photos that are slightly wrong.

**An SVG or HTML page printed from the browser.** One source, rendered by the app. But browsers
scale, add headers and margins, and fit to the paper by default, and a page that comes out at 97%
puts every point the app looks for in the wrong place. A PDF printed "at actual size" is the most
reliable way to get inches on paper.

**A PDF library** (jsPDF, pdf-lib) in a build script. A dependency to draw rectangles and a few
lines of text.

**One description in `core/`, a hand-written PDF from it.** Chosen.

## Decision

[`core/image/page.ts`](../../src/core/image/page.ts) is the only place the page exists: the paper
size, where each marker is and its code, the placement window, every patch and its ink, and every
spot of bare paper that is sampled. The detector reads it; so does
[`scripts/build-photo-page.ts`](../../scripts/build-photo-page.ts), which writes
`public/photo-page.pdf` from it. Change a number and both move. The tests render the page from the
same description, so a layout the detector cannot read fails CI before anyone prints it. This is a
**single source of truth**, and the general pattern is the one behind generating API clients from a
schema instead of writing them alongside it.

The PDF is written by hand: one page, a content stream of filled rectangles and Helvetica text (a
font every PDF reader has, so nothing is embedded and nothing is fetched), and the cross-reference
table the format needs. It is about 5 KB. Colours are DeviceCMYK, so black ink is asked for as
black ink and not as three colours. Each marker is one path of many rectangles, so no hairline seams
show between neighbouring cells.

**The layout**, in inches on US Letter:

- **Markers**, 1.2 in square, in the four corners with 0.6 in of margin, outside any printer's
  unprintable edge.
- **The placement window**, a 5.25 in square outlined in thin grey. A 4-inch square that is a
  quarter-inch large still has more than half an inch of paper round it. Nothing is printed inside
  it, so whatever is not paper there is square.
- **Two rows of patches** below it: ten black-ink greys, and ten colour patches that nothing reads
  yet.
- **Short instructions**, top and bottom, between the markers.

**Finding the square**, in [`pageFind.ts`](../../src/core/image/pageFind.ts): the window is warped
flat at 40 pixels an inch, and each pixel is marked as yarn if it is much darker than the paper,
coloured, or textured. The largest blob, after a **morphological closing** to bridge the holes of a
lacy square, is the square. Its edges are found one side at a time - a straight line fitted to how
far out the yarn reaches along that side - and the corners are where adjacent lines meet, so a
square that is not quite square gets its own four corners, not those of the nearest rectangle.

**The person still decides.** What is found is placed on the editor's four corner handles, which
can be dragged before "Use photo" exactly as before. If the page is found but the square is not
(an empty page, or a square the colour of the paper), the handles go to the window's corners. If
the page is not found, the editor starts as it always did. A handle the person has already moved is
never moved by detection.

## Consequences

- **Printed size is a promise the printer makes.** The page is drawn at actual size; a printer told
  to fit it to the paper shrinks it. Detection does not care - the markers are found wherever they
  are - but the instructions ask for actual size so the window is the size it says.
- **The page's version is part of it.** `PAGE_VERSION` is printed on the sheet. A later layout that
  moves things must change the marker codes too, so that an old printout is not read with new
  positions.
- **It is one printout per set of photos.** Colours are balanced against the printout's own greys,
  so reprinting on another printer starts a new reference ([ADR 0055](0055-page-colour-correction-is-flat-field-and-a-grey-ramp.md)).
- **The page is precached** with the app shell, so it can be printed offline.
- **A hand-written PDF writer is code to keep**, though a small one. It has no test of its own; the
  output was checked by rendering it with `pdftoppm` and by eye.
