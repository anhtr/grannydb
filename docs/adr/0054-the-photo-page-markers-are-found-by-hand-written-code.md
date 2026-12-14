# ADR 0054 - The photo page's markers are found by hand-written code

**Status:** accepted · 2026-12-14

## Context

Marking four corners by hand ([ADR 0049](0049-the-perspective-warp-is-hand-written.md)) works, and
it is four careful drags for every one of several hundred squares. The owner's answer is a printed
page: lay the square on it, photograph it, and let the app find the square. For that the app has to
know, from the photo alone, where the page is and which way up - which is the job **fiducial
markers** do. A fiducial is a mark put in a scene on purpose so that software can find it: the
squares in the corners of a QR code, the ArUco and AprilTag markers robots use to find their way
round a room, the crosses on a document scanner's lid.

The page has four, one in each corner. Each is a black square with a 4 × 4 code inside, the design
ArUco and AprilTag share: a black square is the easiest thing in a photo to find, and the code says
which corner of the page it is and which way it is turned. Knowing where all four corners of four
markers are on the paper and in the photo gives the homography from the page to the photo, and
from that, where everything else printed on the page is.

The question is where the code that finds them comes from.

## Options

**OpenCV.js**, whose `aruco` module does exactly this. Rejected for the reason ADR 0049 rejected it
for the warp: several megabytes of WebAssembly in an app shell of a few hundred kilobytes that the
service worker precaches ([ADR 0027](0027-hand-written-service-worker-and-install.md)).

**A small ArUco or AprilTag port** (js-aruco and its successors; AprilTag's C library compiled to
WebAssembly). Small enough, and it would be the project's first image library. It would also run on
the origin that holds a GitHub token in `localStorage`, which is the reason for invariant 6: no
third-party runtime code that does not have to be there. An npm package bundled into the app is
not a CDN script, so the invariant is not broken by the letter, but its spirit is that every line
of runtime code is one the project can read. Rejected: what is needed is a few hundred lines.

**The browser's `BarcodeDetector`.** Built in, so no download - but it reads QR codes and barcodes,
not square markers, it is missing from Firefox and from desktop Chrome on most systems, and a QR
code tells you where its own three finder squares are, not where the page's corners are. Rejected.

**QR codes in the corners**, read by hand-written code. A QR code needs a decoder with error
correction and masks to read its contents, and the contents here are two bits (which corner).
Rejected as the wrong tool.

**Write it.**

## Decision

[`core/image/markers.ts`](../../src/core/image/markers.ts) runs the standard pipeline, cut down to
one known page:

1. **Adaptive threshold.** A pixel is dark if it is 15% darker than the average of the square
   around it. Each average comes from an **integral image** - a table in which every entry is the
   sum of everything above and to the left of it, so the sum over any rectangle is four lookups.
   A fixed threshold would fail on a page lit brightly at one end and dimly at the other.
   It runs at two neighbourhood sizes, because the right one depends on how far away the page was.
2. **Connected components**, by flood fill with an explicit stack. Each marker's border is one blob.
   Blobs of the wrong size or shape are dropped at once.
3. **A quadrilateral per blob**: the two outline points furthest apart are a diagonal, and the
   points furthest from it on each side are the other two corners. A blob that does not fill the
   quadrilateral is not four-sided and is dropped.
4. **Refined corners.** A straight line is fitted to each side's edge pixels by total least squares
   and adjacent lines are intersected. A corner read off a single pixel is good to a pixel; a line
   through a hundred edge pixels is good to a fraction of one.
5. **Decoding.** The 6 × 6 cells are read through the quadrilateral, each as the average of nine
   points in its middle. Black and white are told apart by a threshold halfway between the border
   cells (black by design) and the ring of paper just outside them (white by design), so each marker
   carries its own reference. The inner cells are compared with every code, at every quarter turn.

The page is then fitted with **all sixteen corners at once**, by least squares
(`fitHomography`, [`homography.ts`](../../src/core/image/homography.ts)). Four points determine a
homography exactly, and take each point's error straight into it; sixteen let the errors average
out. If one marker disagrees with the others it is dropped and the rest refitted, and three markers
are enough, so a thumb on one corner does not stop it.

**The codes are this project's own**, not an ArUco dictionary, chosen by searching all 65,536
four-by-four patterns for four that differ from each other in at least seven cells at every turn,
and from their own turns in at least six. One wrong cell is forgiven. A test checks the distances,
so a code cannot be edited into a weaker one unnoticed.

## Consequences

- **No dependency, nothing added to the shell beyond the code.** Detection on a 1.5-megapixel
  photo takes about a fifth of a second on a laptop, in Node. It runs once, when the editor opens,
  behind a "Looking for the photo page" line; a phone will be slower and has not been timed.
- **It is tested as arithmetic.** The tests render the page from its own description through a
  camera homography, with a lamp that is brighter on one side and tinted, haze and noise, and check
  that every marker is found within a pixel and a half and every point of the page within one. One
  test photographs the page upside down, one with a marker covered, and one with no page at all.
- **The page is only a starting place.** What it finds goes into the corner editor's handles; the
  person can move them, and nothing is kept until they press Use. A wrong detection costs a drag,
  not a bad photo.
- **A page that is not flat is fitted anyway.** The first real photo, of a sheet lying on a bed,
  had markers up to 9 pixels off any one flat plane, against a tolerance of a sixth of a cell
  (about 6 pixels), and a downscaled copy of it failed the fit outright. The tolerance is now
  three-quarters of a cell: a curl is still far less than that, and a marker misread as another is
  off by inches. What a flat-page fit gets slightly wrong is then left to the readings that depend
  on it, which look for the patch they want instead of trusting the fit
  ([ADR 0055](0055-page-colour-correction-is-flat-field-and-a-grey-ramp.md)) - and to the corner
  handles.
- **What it does not handle.** A marker in deep shadow or glare, and a printout mirrored by the
  printer. Motion blur that smears the code cells is a retake. Detection that
  fails says how many markers it saw and leaves the corners where they always started.
- **The project owns more numerical code**, which fails quietly. The marker tests and the
  rendered-photo tests are what stand in for a library's years of bug reports.
