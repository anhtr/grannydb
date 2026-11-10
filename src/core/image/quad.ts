/**
 * The four corners a person puts on a photographed square, and whether they can be used.
 *
 * Coordinates are pixels of the picture being cropped, x to the right and y **down**, as a canvas
 * has them. That matters for one thing below: which way round "clockwise" is.
 */

export interface Point {
  x: number
  y: number
}

/** Corners in a fixed order: top left, top right, bottom right, bottom left. */
export type Quad = readonly [Point, Point, Point, Point]

/** What each corner is called, in `Quad` order. */
export const CORNER_NAMES = ['Top left', 'Top right', 'Bottom right', 'Bottom left'] as const

/** Edges shorter than this are a slip of the finger, not a square. */
const MIN_EDGE = 16

/**
 * The sine of the smallest turn allowed at a corner, about three degrees. At zero three corners
 * are in a line and the shape is a triangle, which has no square to recover; just above zero the
 * arithmetic still runs and produces a smear.
 */
const MIN_TURN = 0.05

/** Where the corners start: a centred square, inset so every handle is on the picture and visible. */
export function defaultQuad(width: number, height: number): Quad {
  const side = Math.min(width, height) * 0.8
  const left = (width - side) / 2
  const top = (height - side) / 2
  return [
    { x: left, y: top },
    { x: left + side, y: top },
    { x: left + side, y: top + side },
    { x: left, y: top + side },
  ]
}

export function clampPoint(point: Point, width: number, height: number): Point {
  return { x: Math.min(Math.max(point.x, 0), width), y: Math.min(Math.max(point.y, 0), height) }
}

export function withCorner(quad: Quad, index: number, point: Point): Quad {
  return quad.map((corner, i) => (i === index ? point : corner)) as unknown as Quad
}

const distance = (a: Point, b: Point): number => Math.hypot(b.x - a.x, b.y - a.y)

/**
 * Why these corners cannot be used, in words for the person dragging them, or null if they can.
 *
 * The test is that walking the corners in order turns the **same way at every one**: right, in
 * this order, with y pointing down. Each turn is the sign of a cross product, and the three ways
 * of getting it wrong each show up as a sign:
 *
 *   - one corner pushed inside the others (a dart): one turn goes left
 *   - two corners swapped (a bow tie): two turns go left
 *   - the whole thing flipped over: every turn goes left, and the photo would come out mirrored
 *
 * A convex shape is what a square looks like from any angle, so anything else is a mistake rather
 * than an unusual view - and the warp, given one, would fold the picture over itself.
 */
export function quadProblem(quad: Quad): string | null {
  for (let i = 0; i < 4; i++) {
    if (distance(quad[i], quad[(i + 1) % 4]) < MIN_EDGE) {
      return 'The corners are too close together. Drag them out to the corners of the square.'
    }
  }
  for (let i = 0; i < 4; i++) {
    const a = quad[i]
    const b = quad[(i + 1) % 4]
    const c = quad[(i + 2) % 4]
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
    if (cross / (distance(a, b) * distance(b, c)) < MIN_TURN) {
      return 'The corners are crossed over. Each one belongs on its own corner of the square.'
    }
  }
  return null
}

/**
 * How many pixels square the straightened picture should be: the longest edge as photographed.
 * Longer would invent detail; shorter would throw away detail the nearest edge really has.
 */
export function quadSide(quad: Quad): number {
  let longest = 0
  for (let i = 0; i < 4; i++) longest = Math.max(longest, distance(quad[i], quad[(i + 1) % 4]))
  return Math.max(1, Math.round(longest))
}
