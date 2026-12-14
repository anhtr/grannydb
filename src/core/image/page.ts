import type { Point } from './quad'

/**
 * The printed photo page: one description of it, read by the script that draws the PDF and by the
 * code that finds it in a photo.
 *
 * Everything the app knows about the page - where its markers are, which code each carries, where
 * the square goes, where each patch is printed and what ink it was printed with - is here and
 * nowhere else. `scripts/build-photo-page.ts` draws the PDF from these numbers and
 * `findPage` (`pageFind.ts`) looks for the same numbers in a photo, so the paper and the code that
 * reads it cannot drift apart. It is the **single source of truth** pattern, and the same move as
 * the icons' artwork being one description written out as both SVG and PNG.
 *
 * Units are inches, measured from the top left of the sheet with y pointing **down**, as a canvas
 * has it. The PDF script turns them into points and flips y.
 *
 * Positions are what the page *is*, not where a printer will put it. A printer that shrinks the
 * page to fit moves every mark by the same scale, and a scale is one of the things a homography
 * absorbs: the app finds the markers and works out everything else from where they are, so a
 * page printed at 97% is read exactly as well as one at 100%.
 */

/** US Letter, portrait. */
export const PAGE_WIDTH = 8.5
export const PAGE_HEIGHT = 11

/** Which layout this is. A new layout gets new marker codes, so an old printout is never misread. */
export const PAGE_VERSION = 1

/**
 * A marker is a 6 × 6 grid of cells: a black border one cell wide around 4 × 4 cells of code. It is
 * the design of ArUco and AprilTag markers - a black square is the easiest thing in a photo to
 * find, and the code inside says which corner of the page this is and which way up it is. The codes
 * are this project's own, not an ArUco dictionary, chosen so that no two differ in fewer than seven
 * cells however either is turned (see `markerDistances` in the tests).
 */
export const MARKER_CELLS = 6
export const MARKER_SIZE = 1.2
export const MARKER_CELL = MARKER_SIZE / MARKER_CELLS

export interface MarkerSpec {
  id: number
  /** Top left corner of the marker's black border on the page. */
  x: number
  y: number
  /** The 4 × 4 code, row by row from the marker's own top; 1 is black. */
  code: readonly string[]
}

/**
 * 0.6 inches in from every edge. Home printers will not print within about a quarter of an inch of
 * the edge, and a marker also needs a cell's width of white around it (its **quiet zone**) to be
 * told apart from whatever it is next to.
 */
export const MARKERS: readonly MarkerSpec[] = [
  { id: 0, x: 0.6, y: 0.6, code: ['1011', '1011', '0100', '0111'] },
  { id: 1, x: 6.7, y: 0.6, code: ['1010', '0111', '1110', '1000'] },
  { id: 2, x: 6.7, y: 9.2, code: ['0110', '0001', '1010', '0011'] },
  { id: 3, x: 0.6, y: 9.2, code: ['1011', '0100', '0001', '0101'] },
]

/** A marker's four corners on the page, clockwise from its own top left. */
export function markerCorners(marker: MarkerSpec): [Point, Point, Point, Point] {
  const { x, y } = marker
  return [
    { x, y },
    { x: x + MARKER_SIZE, y },
    { x: x + MARKER_SIZE, y: y + MARKER_SIZE },
    { x, y: y + MARKER_SIZE },
  ]
}

/**
 * Where the square goes: an outlined frame 5.25 inches across, for squares of about four. Plain
 * paper inside, deliberately - anything printed in it would be found as part of the square.
 */
export const WINDOW = { x: 1.625, y: 2.25, size: 5.25 } as const

/**
 * Patches of known ink. The grey row is black ink alone at ten strengths, and is what the colour
 * correction reads (`pageShading.ts`). The colour row is printed for a later, calibrated
 * correction and is not read yet: what an office printer makes of "100% cyan" varies far more
 * than the correction could make up for, so those patches mean nothing until they have been
 * measured.
 */
export interface PatchSpec {
  name: string
  kind: 'grey' | 'colour'
  /** Ink, 0..1 of each of cyan, magenta, yellow and black. */
  cmyk: readonly [number, number, number, number]
  /** Centre on the page. */
  x: number
  y: number
}

export const PATCH_SIZE = 0.44
const PATCH_PITCH = 0.5
const PATCH_LEFT = 1.75 + PATCH_SIZE / 2

const GREY_ROW = 8.0 + PATCH_SIZE / 2
const COLOUR_ROW = 8.5 + PATCH_SIZE / 2

const GREYS = [1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1]
const COLOURS: readonly (readonly [string, readonly [number, number, number, number]])[] = [
  ['Cyan', [1, 0, 0, 0]],
  ['Magenta', [0, 1, 0, 0]],
  ['Yellow', [0, 0, 1, 0]],
  ['Red', [0, 1, 1, 0]],
  ['Green', [1, 0, 1, 0]],
  ['Blue', [1, 1, 0, 0]],
  ['Light cyan', [0.4, 0, 0, 0]],
  ['Light magenta', [0, 0.4, 0, 0]],
  ['Light yellow', [0, 0, 0.4, 0]],
  ['Three-ink grey', [0.4, 0.3, 0.3, 0]],
]

export const PATCHES: readonly PatchSpec[] = [
  ...GREYS.map((k, i) => ({
    name: `Black ${Math.round(k * 100)}%`,
    kind: 'grey' as const,
    cmyk: [0, 0, 0, k] as const,
    x: PATCH_LEFT + i * PATCH_PITCH,
    y: GREY_ROW,
  })),
  ...COLOURS.map(([name, cmyk], i) => ({ name, kind: 'colour' as const, cmyk, x: PATCH_LEFT + i * PATCH_PITCH, y: COLOUR_ROW })),
]

/**
 * Bare paper, read to measure how the light falls across the page. A ring a quarter of an inch
 * outside the frame, and two points either side of each row of patches so the patches are inside
 * the area measured rather than beyond it.
 */
export const PAPER_SAMPLES: readonly Point[] = (() => {
  const points: Point[] = []
  const { x, y, size } = WINDOW
  const gap = 0.25
  for (let i = 0; i <= 7; i++) {
    const along = x + (i * size) / 7
    points.push({ x: along, y: y - gap }, { x: along, y: y + size + gap })
  }
  for (let j = 1; j <= 6; j++) {
    const down = y + (j * size) / 7
    points.push({ x: x - gap, y: down }, { x: x + size + gap, y: down })
  }
  for (const row of [GREY_ROW, COLOUR_ROW]) points.push({ x: 1.45, y: row }, { x: 7.05, y: row })
  return points
})()

/** Radius of the disc read at each paper point and in the middle of each patch, in inches. */
export const PAPER_RADIUS = 0.07
export const PATCH_RADIUS = PATCH_SIZE * 0.2

/**
 * How far from its place on a flat page each reading may move to find even ground, in inches. A
 * patch's disc can move this far and still be inside the patch, so a sheet that curls by up to
 * about a quarter of a patch is still read right.
 */
export const PAPER_SEARCH = 0.06
export const PATCH_SEARCH = 0.12
