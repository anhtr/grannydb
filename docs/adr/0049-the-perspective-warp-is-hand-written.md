# ADR 0049 - The perspective warp is hand-written

**Status:** accepted · 2026-11-10

## Context

A photo of a granny square is never taken from directly above. The square comes out as a
four-sided shape with no two sides parallel, and the stored photo has to be a true square, so that
400 of them line up in a list and can later be laid side by side as a blanket. Cropping cannot do
that: a crop keeps a rectangle of the photo, and the square is not a rectangle in the photo.

What can is a **perspective warp** (a homography): mark the four corners, and compute the picture
as it would look with those corners pulled out to the corners of a square. It is the operation
behind every document-scanning app. The question is where the code for it comes from.

## Options

**OpenCV.js.** `getPerspectiveTransform` and `warpPerspective` are exactly this, written and tested
by people who do it for a living. It is also a WebAssembly build of a whole computer-vision library,
several megabytes, for two functions. The service worker precaches the app shell so the page opens
offline ([ADR 0027](0027-hand-written-service-worker-and-install.md)); that shell is a few hundred
kilobytes today. Rejected on size alone.

**A small npm package for the matrix**, of which there are several. The matrix is the smaller half
of the problem - eight equations - and a package for it still leaves the pixel loop to write. It
would add a runtime dependency to an origin that keeps a GitHub token in `localStorage`
([operations](../06-operations.md)), which this project has so far avoided for anything it can
reasonably do itself. Rejected: the saving is about forty lines.

**Canvas 2D, by cutting the picture into triangles.** `drawImage` can scale, rotate and shear - an
affine map - but cannot make a far edge shorter than a near one, and there is no 2D-canvas call
that can. The workaround is to split the shape into many small triangles and draw each with its own
affine map, which approximates perspective and leaves faint seams where the triangles meet.
Rejected: more code than doing it exactly, for a worse picture.

**WebGL.** A textured quad with perspective-correct interpolation is what a GPU is for, and it
would be the fastest by far. It also means shaders, a second kind of canvas context with its own
limits and failure modes on phones, reading the pixels back out, and a core operation that cannot
run in Node at all - so it could not be tested where the rest of `core/` is. Rejected: speed is
not the constraint for one photo at a time.

**Write it**, in TypeScript over typed arrays.

## Decision

[`core/image/homography.ts`](../../src/core/image/homography.ts) solves for the matrix and applies
it: a hundred and sixty lines, a good half of them explanation, with no imports beyond its own
types.

- **The matrix** comes from eight linear equations, two per corner, solved by Gauss-Jordan
  elimination with partial pivoting. The answer is then checked by sending each corner through it,
  because corners in a line satisfy the equations without describing a shape.
- **The pixels** are filled by **inverse mapping**: the loop runs over the output square and asks
  where in the photo each pixel comes from, so every output pixel is written exactly once. Mapping
  forwards - each photo pixel pushed to where it lands - leaves holes where the picture is
  stretched. In data terms it is a **gather, not a scatter**: iterate over the rows you want out
  and look each one up, and none can be missing or written twice.
- **Each value** is a bilinear mix of the four source pixels around the point it comes from.
- **Unusable shapes are refused before the warp**, by
  [`quadProblem`](../../src/core/image/quad.ts): crossed or mirrored corners, and corners too close
  together to be a deliberate shape.

The output is as many pixels across as the shape's longest edge had in the photo, and the encoder
scales down from there.

## Consequences

- **It is tested as arithmetic, in Node.** A chequerboard is drawn in perspective with one
  homography and straightened with another, and every cell is checked. No browser, no fixtures on
  disk. This is the `core/` rule earning its keep: the same split as
  [`encodePolicy.ts`](../../src/core/image/encodePolicy.ts), where the decision is separated from
  the canvas call that carries it out ([app architecture](../05-app-architecture.md#three-kinds-of-test-for-one-feature)).
- **No dependency, and nothing added to the shell** beyond the code itself.
- **It runs on the main thread**, once per photo, when "Use photo" is pressed, and the page does
  not respond while it does. The live preview in the editor is the same function at 192 pixels and
  is not noticeable. The full-size run has not been timed on a slow phone; if it turns out to
  matter, the function takes plain arrays and returns one, so it can move to a worker unchanged.
- **Memory.** The editor holds the working picture twice - the canvas and its pixels as an array,
  about 12 MB each for a picture of 2048 by 1536 - for as long as it is open. Capping the working
  copy at 2048 pixels (`decode.ts`) is what bounds this.
- **Bilinear sampling is the floor of acceptable, not the ceiling.** It is right when the output
  has about as many pixels as the shape did, which is why the output size is taken from the shape.
  It does not sharpen, and it does not undo lens distortion: a square photographed close with a
  wide-angle lens has curved edges, and four corners cannot describe a curve.
- **It assumes the square is flat.** A corner curling up off the table is straightened as if it
  were lying down. Blocking the square first, or holding it flat, is the fix; software is not.
- **The project now owns some numerical code**, and numerical code fails quietly. The pivoting and
  the check on the solution are there because the first version returned a matrix for three corners
  in a line. A library would have had that bug found already.
