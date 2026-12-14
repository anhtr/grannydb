import { homography, project } from './homography'
import type { Pixels } from './levels'
import { MARKER_CELLS, MARKERS } from './page'
import { quadProblem } from './quad'
import type { Point, Quad } from './quad'

/**
 * Finding the photo page's corner markers in a photo.
 *
 * This is the pipeline every square-marker detector (ArUco, AprilTag) runs, cut down to what one
 * known page needs:
 *
 *   1. **Threshold**: decide which pixels are dark, each against the average of its neighbourhood,
 *      so a page lit brightly at one end and dimly at the other is still read right at both.
 *   2. **Connected components**: group the dark pixels into blobs. Every marker's black border is
 *      one blob; so is every letter of the text and every dark stitch.
 *   3. **A quadrilateral per blob**: the four points of its outline that are furthest apart. Most
 *      blobs are not four-sided and fail here or at the next step.
 *   4. **Refine the corners**: fit a straight line to each side's edge pixels and intersect the
 *      lines. A corner read off one pixel is only as good as that pixel; a line through a hundred
 *      edge pixels is good to a fraction of one.
 *   5. **Decode**: read the 6 × 6 cells through the quadrilateral and compare the inner 4 × 4 with
 *      each marker's code at each of four turns. A blob that is not a marker almost never matches
 *      a code to within a cell, and the turn that matches says which corner is the marker's own
 *      top left.
 *
 * Every step is a filter; nothing needs to be right about a blob that the next step will throw
 * away. It is hand-written for the same reasons as the warp
 * ([ADR 0054](../../../docs/adr/0054-the-photo-page-markers-are-found-by-hand-written-code.md)).
 */

export interface FoundMarker {
  id: number
  /** In the photo, clockwise from the marker's own top left - whichever way up it was photographed. */
  corners: Quad
  /** Cells of the code that read wrong. */
  errors: number
}

/** A cell more than this many wrong and the blob is not that marker. The codes differ by seven or more. */
const MAX_ERRORS = 1

/** A pixel is dark when it is this much below the average around it. */
const DARKER_BY = 0.15

/** Perceived brightness, as a byte: the Rec. 709 weights, in integers. */
export function luminance(pixels: Pixels): Uint8Array {
  const { data, width, height } = pixels
  const out = new Uint8Array(width * height)
  for (let i = 0, at = 0; i < out.length; i++, at += 4) {
    out[i] = (data[at] * 54 + data[at + 1] * 183 + data[at + 2] * 19) >> 8
  }
  return out
}

/**
 * Every marker found, at most one per id. Tried with a neighbourhood of two sizes: one suits a page
 * that fills the photo, the other one photographed from further away, and a page that fills only
 * part of the frame is the usual case.
 */
export function findMarkers(pixels: Pixels): FoundMarker[] {
  const { width, height } = pixels
  const lum = luminance(pixels)
  const shorter = Math.min(width, height)
  const best = new Map<number, FoundMarker & { area: number }>()
  for (const radius of [Math.round(shorter / 25), Math.round(shorter / 60)]) {
    const dark = threshold(lum, width, height, Math.max(radius, 4))
    for (const candidate of quadrilaterals(dark, width, height)) {
      const found = decode(lum, width, height, candidate.quad)
      if (!found) continue
      const was = best.get(found.id)
      if (!was || found.errors < was.errors || (found.errors === was.errors && candidate.area > was.area)) {
        best.set(found.id, { ...found, area: candidate.area })
      }
    }
    if (best.size === MARKERS.length) break
  }
  return [...best.values()].map(({ id, corners, errors }) => ({ id, corners, errors })).sort((a, b) => a.id - b.id)
}

/**
 * Dark pixels, 1, against a square neighbourhood `radius` out each way. The neighbourhood sums
 * come from an **integral image** (each entry is the sum of everything above and to the left of
 * it), so any rectangle's sum is four lookups however big the rectangle.
 */
export function threshold(lum: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const stride = width + 1
  const integral = new Float64Array(stride * (height + 1))
  for (let y = 0; y < height; y++) {
    let row = 0
    for (let x = 0; x < width; x++) {
      row += lum[y * width + x]
      integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1] + row
    }
  }
  const out = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    const top = Math.max(y - radius, 0)
    const bottom = Math.min(y + radius + 1, height)
    for (let x = 0; x < width; x++) {
      const left = Math.max(x - radius, 0)
      const right = Math.min(x + radius + 1, width)
      const sum =
        integral[bottom * stride + right] - integral[top * stride + right] - integral[bottom * stride + left] + integral[top * stride + left]
      const count = (bottom - top) * (right - left)
      if (lum[y * width + x] * count < sum * (1 - DARKER_BY)) out[y * width + x] = 1
    }
  }
  return out
}

interface Candidate {
  quad: Quad
  area: number
}

/** Each dark blob of a plausible size that has four clear corners, as a refined quadrilateral. */
function quadrilaterals(dark: Uint8Array, width: number, height: number): Candidate[] {
  const shorter = Math.min(width, height)
  // A marker under 2% of the photo's shorter side has cells of a few pixels: too few to read.
  const minSide = Math.max(18, shorter * 0.02)
  const maxSide = shorter * 0.5
  const labels = new Int32Array(width * height)
  const stack = new Int32Array(width * height)
  const members = new Int32Array(width * height)
  const out: Candidate[] = []
  let label = 0

  for (let start = 0; start < dark.length; start++) {
    if (!dark[start] || labels[start]) continue
    label++
    // Flood fill, eight-connected, with an explicit stack: recursion would overflow on a big blob.
    let top = 0
    let count = 0
    stack[top++] = start
    labels[start] = label
    let minX = width
    let maxX = 0
    let minY = height
    let maxY = 0
    while (top > 0) {
      const at = stack[--top]
      members[count++] = at
      const x = at % width
      const y = (at - x) / width
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy
        if (ny < 0 || ny >= height) continue
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx
          if (nx < 0 || nx >= width) continue
          const next = ny * width + nx
          if (dark[next] && !labels[next]) {
            labels[next] = label
            stack[top++] = next
          }
        }
      }
    }

    const boxW = maxX - minX + 1
    const boxH = maxY - minY + 1
    if (boxW < minSide || boxH < minSide || boxW > maxSide || boxH > maxSide) continue
    if (boxW > boxH * 3 || boxH > boxW * 3) continue
    // A marker is at least its border: 20 of 36 cells, less what perspective takes off.
    if (count < boxW * boxH * 0.25) continue

    const candidate = toQuadrilateral(members.subarray(0, count), labels, label, width, height, maxX, minY, maxY)
    if (candidate) out.push({ quad: candidate, area: count })
  }
  return out
}

function toQuadrilateral(
  members: Int32Array,
  labels: Int32Array,
  label: number,
  width: number,
  height: number,
  maxX: number,
  minY: number,
  maxY: number,
): Quad | null {
  // The outline: the leftmost and rightmost pixel of each row, as pixel centres.
  const rows = maxY - minY + 1
  const left = new Int32Array(rows).fill(maxX + 1)
  const right = new Int32Array(rows).fill(-1)
  const edge: Point[] = []
  for (const at of members) {
    const x = at % width
    const y = (at - x) / width
    const r = y - minY
    if (x < left[r]) left[r] = x
    if (x > right[r]) right[r] = x
    const outside =
      x === 0 || x === width - 1 || y === 0 || y === height - 1 ||
      labels[at - 1] !== label || labels[at + 1] !== label || labels[at - width] !== label || labels[at + width] !== label
    if (outside) edge.push({ x: x + 0.5, y: y + 0.5 })
  }
  const extremes: Point[] = []
  for (let r = 0; r < rows; r++) {
    if (right[r] < 0) continue
    extremes.push({ x: left[r] + 0.5, y: minY + r + 0.5 }, { x: right[r] + 0.5, y: minY + r + 0.5 })
  }
  const hull = convexHull(extremes)
  if (hull.length < 4) return null

  // The diameter of the outline is a diagonal of any quadrilateral seen in perspective; the points
  // furthest from it either side are the other two corners.
  let a = 0
  let b = 0
  let far = -1
  for (let i = 0; i < hull.length; i++) {
    for (let j = i + 1; j < hull.length; j++) {
      const d = (hull[i].x - hull[j].x) ** 2 + (hull[i].y - hull[j].y) ** 2
      if (d > far) {
        far = d
        a = i
        b = j
      }
    }
  }
  const p = hull[a]
  const q = hull[b]
  let plus: Point | null = null
  let minus: Point | null = null
  let plusD = 0
  let minusD = 0
  for (const point of hull) {
    const side = (q.x - p.x) * (point.y - p.y) - (q.y - p.y) * (point.x - p.x)
    if (side > plusD) {
      plusD = side
      plus = point
    } else if (-side > minusD) {
      minusD = -side
      minus = point
    }
  }
  if (!plus || !minus) return null
  // Clockwise on screen (y down) is a positive turn from p to q to the point on the plus side.
  const coarse: Quad = [p, minus, q, plus]
  if (quadProblem(coarse)) return null

  // Four corners are a quadrilateral; the blob has to actually be one, not a blob with four points.
  const quadArea = area(coarse)
  const hullArea = area(hull)
  if (quadArea < hullArea * 0.85) return null

  return refine(coarse, edge) ?? coarse
}

/** Each side's line, fitted to the edge pixels along its middle, and the corners where they meet. */
function refine(quad: Quad, edge: readonly Point[]): Quad | null {
  const lines: { point: Point; direction: Point }[] = []
  for (let i = 0; i < 4; i++) {
    const a = quad[i]
    const b = quad[(i + 1) % 4]
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    const along = { x: (b.x - a.x) / length, y: (b.y - a.y) / length }
    // Outward, for a quadrilateral going clockwise on screen.
    const outward = { x: along.y, y: -along.x }
    const near = Math.max(2, length * 0.06)
    const points = edge.filter((point) => {
      const t = ((point.x - a.x) * along.x + (point.y - a.y) * along.y) / length
      const off = (point.x - a.x) * outward.x + (point.y - a.y) * outward.y
      return t > 0.12 && t < 0.88 && Math.abs(off) <= near
    })
    const line = fitLine(points)
    if (!line) return null
    // The edge pixels' centres are half a pixel inside the edge they belong to.
    const direction = line.direction.x * along.x + line.direction.y * along.y < 0 ? { x: -line.direction.x, y: -line.direction.y } : line.direction
    lines.push({ point: { x: line.point.x + outward.x * 0.5, y: line.point.y + outward.y * 0.5 }, direction })
  }
  const corners: Point[] = []
  for (let i = 0; i < 4; i++) {
    const corner = intersect(lines[(i + 3) % 4], lines[i])
    if (!corner) return null
    const moved = Math.hypot(corner.x - quad[i].x, corner.y - quad[i].y)
    const side = Math.hypot(quad[(i + 1) % 4].x - quad[i].x, quad[(i + 1) % 4].y - quad[i].y)
    if (moved > Math.max(3, side * 0.08)) return null
    corners.push(corner)
  }
  return corners as unknown as Quad
}

/**
 * The straight line nearest to the points, measured square to the line (total least squares):
 * through their centre, along the direction they spread most. An ordinary regression of y on x
 * would measure error vertically and fail on a vertical side.
 */
export function fitLine(points: readonly Point[]): { point: Point; direction: Point } | null {
  if (points.length < 5) return null
  let cx = 0
  let cy = 0
  for (const p of points) {
    cx += p.x
    cy += p.y
  }
  cx /= points.length
  cy /= points.length
  let sxx = 0
  let sxy = 0
  let syy = 0
  for (const p of points) {
    sxx += (p.x - cx) ** 2
    sxy += (p.x - cx) * (p.y - cy)
    syy += (p.y - cy) ** 2
  }
  // The larger eigenvector of [[sxx, sxy], [sxy, syy]], from its angle.
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy)
  return { point: { x: cx, y: cy }, direction: { x: Math.cos(angle), y: Math.sin(angle) } }
}

export function intersect(
  a: { point: Point; direction: Point },
  b: { point: Point; direction: Point },
): Point | null {
  const cross = a.direction.x * b.direction.y - a.direction.y * b.direction.x
  if (Math.abs(cross) < 1e-9) return null
  const t = ((b.point.x - a.point.x) * b.direction.y - (b.point.y - a.point.y) * b.direction.x) / cross
  return { x: a.point.x + t * a.direction.x, y: a.point.y + t * a.direction.y }
}

/** Andrew's monotone chain. Clockwise on screen, no repeated points. */
export function convexHull(points: readonly Point[]): Point[] {
  const sorted = [...points].sort((p, q) => p.x - q.x || p.y - q.y)
  if (sorted.length < 3) return sorted
  const turn = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
  const lower: Point[] = []
  for (const p of sorted) {
    while (lower.length >= 2 && turn(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop()
    lower.push(p)
  }
  const upper: Point[] = []
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i]
    while (upper.length >= 2 && turn(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop()
    upper.push(p)
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)]
}

/** Area of a polygon, by the shoelace formula; positive when clockwise on screen. */
export function area(polygon: readonly Point[]): number {
  let sum = 0
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]
    const b = polygon[(i + 1) % polygon.length]
    sum += a.x * b.y - b.x * a.y
  }
  return Math.abs(sum) / 2
}

/** The marker this quadrilateral is, if it is one, with its corners starting from its own top left. */
function decode(lum: Uint8Array, width: number, height: number, quad: Quad): FoundMarker | null {
  let best: FoundMarker | null = null
  for (let start = 0; start < 4; start++) {
    const turned = [0, 1, 2, 3].map((i) => quad[(start + i) % 4]) as unknown as Quad
    const bits = readCells(lum, width, height, turned)
    if (!bits) return null
    for (const marker of MARKERS) {
      let errors = 0
      for (let row = 0; row < 4; row++) {
        for (let col = 0; col < 4; col++) if (bits[row][col] !== (marker.code[row][col] === '1')) errors++
      }
      if (errors <= MAX_ERRORS && (!best || errors < best.errors)) best = { id: marker.id, corners: turned, errors }
    }
  }
  return best
}

/**
 * The inner 4 × 4 cells, true where black, or null if this is not a marker's border and quiet zone.
 *
 * Each cell is the average of nine points in its middle half, so a corner found a pixel off still
 * reads each cell from inside it. The dividing line between black and white is halfway between the
 * border cells, which are black by design, and the ring of paper just outside, which is white by
 * design: the marker carries its own reference levels.
 */
function readCells(lum: Uint8Array, width: number, height: number, quad: Quad): boolean[][] | null {
  const n = MARKER_CELLS
  const h = homography(
    [
      { x: 0, y: 0 },
      { x: n, y: 0 },
      { x: n, y: n },
      { x: 0, y: n },
    ],
    quad,
  )
  if (!h) return null
  const at = (u: number, v: number): number | null => {
    const p = project(h, { x: u, y: v })
    const x = Math.floor(p.x)
    const y = Math.floor(p.y)
    return x < 0 || y < 0 || x >= width || y >= height ? null : lum[y * width + x]
  }
  const cell = (row: number, col: number): number | null => {
    let sum = 0
    for (const dv of [0.3, 0.5, 0.7]) {
      for (const du of [0.3, 0.5, 0.7]) {
        const value = at(col + du, row + dv)
        if (value === null) return null
        sum += value
      }
    }
    return sum / 9
  }

  const grid: number[][] = []
  for (let row = 0; row < n; row++) {
    const values: number[] = []
    for (let col = 0; col < n; col++) {
      const value = cell(row, col)
      if (value === null) return null
      values.push(value)
    }
    grid.push(values)
  }

  const quiet: number[] = []
  for (let i = 0; i < n; i++) {
    for (const [u, v] of [
      [i + 0.5, -0.5],
      [i + 0.5, n + 0.5],
      [-0.5, i + 0.5],
      [n + 0.5, i + 0.5],
    ]) {
      const value = at(u, v)
      if (value !== null) quiet.push(value)
    }
  }
  if (quiet.length < n * 2) return null
  quiet.sort((p, q) => p - q)
  const white = quiet[Math.floor(quiet.length / 2)]

  let border = 0
  let borderMax = 0
  for (let i = 0; i < n; i++) {
    for (const value of [grid[0][i], grid[n - 1][i], grid[i][0], grid[i][n - 1]]) {
      border += value
      borderMax = Math.max(borderMax, value)
    }
  }
  const black = border / (4 * n)
  if (white - black < 30) return null
  const cut = (white + black) / 2
  if (borderMax >= cut) return null

  return grid.slice(1, n - 1).map((row) => row.slice(1, n - 1).map((value) => value < cut))
}
