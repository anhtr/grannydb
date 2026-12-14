import { fitHomography, invert, project, warpToSquare } from './homography'
import type { Homography } from './homography'
import type { Pixels } from './levels'
import { SRGB_TO_LINEAR } from './levels'
import { convexHull, findMarkers, fitLine, intersect } from './markers'
import type { FoundMarker } from './markers'
import { markerCorners, MARKERS, WINDOW } from './page'
import { pageShading } from './pageShading'
import type { ShadingResult } from './pageShading'
import { quadProblem } from './quad'
import type { Point, Quad } from './quad'

/**
 * From a photo of the photo page to the square's four corners and the page's colour correction.
 *
 * Three steps, each only as trusted as it has checked itself:
 *
 *   1. **The page** (`findPage`): find the markers, and fit the homography that takes the page's
 *      inches to the photo's pixels through all their corners at once. Every other position on
 *      the page - the frame, the paper, the patches - is then known in the photo too, whether or
 *      not anything there can be seen clearly.
 *   2. **The square** (`findSquare`): straighten the frame into a picture of its own, in which the
 *      square is no longer in perspective, and find it there against the paper.
 *   3. **The colours** (`pageShading`): read the paper and the grey row.
 *
 * The result only places the corners in the editor. The person can move them before anything is
 * kept, and a page that is not found leaves the editor as it was before there was a page.
 */

export interface FoundPage {
  /** Page inches to photo pixels. */
  photoFromPage: Homography
  pageFromPhoto: Homography
  markers: readonly FoundMarker[]
}

export type PageResult = { ok: true; page: FoundPage } | { ok: false; reason: string; markers: number }

/** At least three markers: twelve corners for the eight numbers of a homography, and one marker can be under a thumb. */
const MIN_MARKERS = 3

export function findPage(pixels: Pixels): PageResult {
  let markers = findMarkers(pixels)
  if (markers.length < MIN_MARKERS) {
    return {
      ok: false,
      markers: markers.length,
      reason:
        markers.length === 0
          ? 'No photo page found. Mark the corners by hand.'
          : `Found ${markers.length} of the page's 4 corner markers. Keep at least 3 in view, or mark the corners by hand.`,
    }
  }

  // Fit, and if one marker disagrees with the others by more than a corner can be misread, fit
  // again without it: a fifth thing in the photo that happened to decode as a marker.
  for (;;) {
    const fit = fitMarkers(markers)
    if (!fit) return { ok: false, markers: markers.length, reason: 'The page markers do not line up. Mark the corners by hand.' }
    const { photoFromPage, worst, worstError, tolerance } = fit
    if (worstError <= tolerance) {
      const pageFromPhoto = invert(photoFromPage)
      if (!pageFromPhoto) break
      return { ok: true, page: { photoFromPage, pageFromPhoto, markers } }
    }
    if (markers.length <= MIN_MARKERS) break
    markers = markers.filter((m) => m.id !== worst)
  }
  return { ok: false, markers: markers.length, reason: 'The page markers do not line up. Mark the corners by hand.' }
}

function fitMarkers(markers: readonly FoundMarker[]) {
  const from: Point[] = []
  const to: Point[] = []
  for (const marker of markers) {
    const spec = MARKERS.find((m) => m.id === marker.id)!
    from.push(...markerCorners(spec))
    to.push(...marker.corners)
  }
  const photoFromPage = fitHomography(from, to)
  if (!photoFromPage) return null
  let worst = -1
  let worstError = 0
  markers.forEach((marker, i) => {
    for (let k = 0; k < 4; k++) {
      const landed = project(photoFromPage, from[i * 4 + k])
      const error = Math.hypot(landed.x - to[i * 4 + k].x, landed.y - to[i * 4 + k].y)
      if (error > worstError) {
        worstError = error
        worst = marker.id
      }
    }
  })
  // A sheet on a soft surface curls, and a curl bends the markers off one flat plane by several
  // pixels; a marker misread as another is off by inches. Three-quarters of a cell sits between.
  const side = Math.hypot(markers[0].corners[1].x - markers[0].corners[0].x, markers[0].corners[1].y - markers[0].corners[0].y)
  return { photoFromPage, worst, worstError, tolerance: Math.max(3, side / 8) }
}

/** The frame on the page, as corners in the photo: where the square would be if it filled it. */
export function windowQuad(page: FoundPage): Quad {
  const { x, y, size } = WINDOW
  return pageQuad(page, x, y, size, size)
}

function pageQuad(page: FoundPage, x: number, y: number, w: number, h: number): Quad {
  return [
    project(page.photoFromPage, { x, y }),
    project(page.photoFromPage, { x: x + w, y }),
    project(page.photoFromPage, { x: x + w, y: y + h }),
    project(page.photoFromPage, { x, y: y + h }),
  ]
}

/** Pixels per inch of the straightened frame the square is looked for in. Stitches are a few pixels at this. */
const SEARCH_RES = 40
/** Left out round the inside of the frame, so its printed outline is not taken for yarn. */
const SEARCH_INSET = 0.1

/**
 * The square's corners in the photo, or null if no square-sized thing is in the frame.
 *
 * In the straightened frame, every pixel is marked as yarn if it is clearly darker than the paper,
 * clearly coloured where the paper is not, or busy where the paper is plain - so a white square is
 * found by its texture and a smooth dark one by its darkness, and the soft, pale, colourless band of
 * its shadow is not found at all. The biggest blob of yarn is then the square. Its smallest
 * enclosing rectangle says roughly where its sides are and which way it is turned; each side is
 * then fitted with a straight line along its outer edge, and the corners are where those lines
 * meet. A line per side, not the rectangle's corners, because a square that is a little wider at
 * one end than the other is not a rectangle, and the person's square is allowed to be neither
 * exactly four inches nor exactly square.
 */
export function findSquare(pixels: Pixels, page: FoundPage, shading?: ShadingResult): Quad | null {
  const origin = { x: WINDOW.x + SEARCH_INSET, y: WINDOW.y + SEARCH_INSET }
  const span = WINDOW.size - 2 * SEARCH_INSET
  const n = Math.round(span * SEARCH_RES)
  const region = pageQuad(page, origin.x, origin.y, span, span)
  if (quadProblem(region)) return null
  const rgba = warpToSquare(pixels, region, n, undefined, shading?.ok ? shading.shading : undefined)

  const yarn = markYarn(rgba, n)
  const blob = largestBlob(yarn, n)
  // A square under two and a half inches is not one of these, and is more likely a stray thread.
  if (!blob || blob.count < (2.5 * SEARCH_RES) ** 2 * 0.6) return null

  const rect = smallestRectangle(blob.outline)
  if (!rect) return null
  const ratio = rect.halfU / rect.halfV
  if (ratio < 0.75 || ratio > 1.33) return null
  if (Math.min(rect.halfU, rect.halfV) * 2 < 2.5 * SEARCH_RES) return null

  const lines = [0, 1, 2, 3].map((side) => edgeLine(blob.mask, n, rect, side))
  if (lines.some((line) => !line)) return null
  const corners: Point[] = []
  for (let i = 0; i < 4; i++) {
    // Corner i is where the side before it meets side i: top left is the left side and the top.
    const corner = intersect(lines[(i + 3) % 4]!, lines[i]!)
    if (!corner) return null
    corners.push(project(page.photoFromPage, { x: origin.x + corner.x / SEARCH_RES, y: origin.y + corner.y / SEARCH_RES }))
  }
  const quad = corners as unknown as Quad
  return quadProblem(quad) ? null : quad
}

/** 1 where a pixel of the straightened frame looks like yarn rather than paper. */
function markYarn(rgba: Uint8ClampedArray, n: number): Uint8Array {
  // The paper's colour, from the edge of the straightened frame: per channel, the median.
  const ring: number[][] = [[], [], []]
  for (let i = 0; i < n; i++) {
    for (const at of [i, (n - 1) * n + i, i * n, i * n + n - 1]) {
      for (let c = 0; c < 3; c++) ring[c].push(SRGB_TO_LINEAR[rgba[at * 4 + c]])
    }
  }
  const paper = ring.map((values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)])
  const paperY = 0.2126 * paper[0] + 0.7152 * paper[1] + 0.0722 * paper[2]

  // Local unevenness: the standard deviation of brightness over 5 × 5, from two integral images.
  const lum = new Float64Array(n * n)
  for (let i = 0; i < n * n; i++) lum[i] = (rgba[i * 4] * 54 + rgba[i * 4 + 1] * 183 + rgba[i * 4 + 2] * 19) / 256
  const stride = n + 1
  const sum = new Float64Array(stride * stride)
  const sumSq = new Float64Array(stride * stride)
  for (let y = 0; y < n; y++) {
    let row = 0
    let rowSq = 0
    for (let x = 0; x < n; x++) {
      const v = lum[y * n + x]
      row += v
      rowSq += v * v
      sum[(y + 1) * stride + x + 1] = sum[y * stride + x + 1] + row
      sumSq[(y + 1) * stride + x + 1] = sumSq[y * stride + x + 1] + rowSq
    }
  }
  const box = (table: Float64Array, l: number, t: number, r: number, b: number) =>
    table[b * stride + r] - table[t * stride + r] - table[b * stride + l] + table[t * stride + l]

  const out = new Uint8Array(n * n)
  const busy = new Uint8Array(n * n)
  for (let y = 0; y < n; y++) {
    const t = Math.max(y - 2, 0)
    const b = Math.min(y + 3, n)
    for (let x = 0; x < n; x++) {
      const at = y * n + x
      const r = SRGB_TO_LINEAR[rgba[at * 4]]
      const g = SRGB_TO_LINEAR[rgba[at * 4 + 1]]
      const bl = SRGB_TO_LINEAR[rgba[at * 4 + 2]]
      const yy = 0.2126 * r + 0.7152 * g + 0.0722 * bl
      const ratio = yy / paperY
      if (ratio < 0.55) {
        out[at] = 1
        continue
      }
      // How far its balance of red, green and blue is from the paper's, at its own brightness.
      const tint = Math.max(Math.abs(r / paper[0] / ratio - 1), Math.abs(g / paper[1] / ratio - 1), Math.abs(bl / paper[2] / ratio - 1))
      if (tint > 0.15) {
        out[at] = 1
        continue
      }
      const l = Math.max(x - 2, 0)
      const rr = Math.min(x + 3, n)
      const count = (b - t) * (rr - l)
      const mean = box(sum, l, t, rr, b) / count
      const spread = Math.sqrt(Math.max(box(sumSq, l, t, rr, b) / count - mean * mean, 0))
      if (spread > 9) busy[at] = 1
    }
  }
  // A 5 × 5 window is uneven wherever it overlaps an edge, so unevenness alone spreads two pixels
  // past the yarn on every side. Shrinking it by the same two pixels puts its edge back.
  const shrunk = morph(busy, n, 2, false)
  for (let i = 0; i < out.length; i++) if (shrunk[i]) out[i] = 1
  return morph(morph(out, n, 2, true), n, 2, false)
}

/**
 * Grow (dilate) or shrink (erode) a mask by a square `radius` out. Growing and then shrinking by the
 * same amount - a **closing** - joins the stitches of an open, lacy square into one blob without
 * moving its outer edge.
 */
function morph(mask: Uint8Array, n: number, radius: number, grow: boolean): Uint8Array {
  {
    const from = mask
    // Separable: a square neighbourhood is a row of a column.
    const rows = new Uint8Array(n * n)
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        let hit = !grow
        for (let d = -radius; d <= radius; d++) {
          const xx = Math.min(Math.max(x + d, 0), n - 1)
          if (grow ? from[y * n + xx] : !from[y * n + xx]) {
            hit = grow
            break
          }
        }
        rows[y * n + x] = hit ? 1 : 0
      }
    }
    const out = new Uint8Array(n * n)
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        let hit = !grow
        for (let d = -radius; d <= radius; d++) {
          const yy = Math.min(Math.max(y + d, 0), n - 1)
          if (grow ? rows[yy * n + x] : !rows[yy * n + x]) {
            hit = grow
            break
          }
        }
        out[y * n + x] = hit ? 1 : 0
      }
    }
    return out
  }
}

/** The biggest four-connected blob: a mask of it, its size, and its outline as row ends. */
function largestBlob(mask: Uint8Array, n: number): { mask: Uint8Array; count: number; outline: Point[] } | null {
  const labels = new Int32Array(n * n)
  const stack = new Int32Array(n * n)
  let best = 0
  let bestCount = 0
  let label = 0
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || labels[start]) continue
    label++
    let top = 0
    let count = 0
    stack[top++] = start
    labels[start] = label
    while (top > 0) {
      const at = stack[--top]
      count++
      const x = at % n
      for (const next of [x > 0 ? at - 1 : -1, x < n - 1 ? at + 1 : -1, at - n, at + n]) {
        if (next < 0 || next >= mask.length || !mask[next] || labels[next]) continue
        labels[next] = label
        stack[top++] = next
      }
    }
    if (count > bestCount) {
      bestCount = count
      best = label
    }
  }
  if (!best) return null
  const out = new Uint8Array(n * n)
  const outline: Point[] = []
  for (let y = 0; y < n; y++) {
    let first = -1
    let last = -1
    for (let x = 0; x < n; x++) {
      if (labels[y * n + x] !== best) continue
      out[y * n + x] = 1
      if (first < 0) first = x
      last = x
    }
    if (first >= 0) outline.push({ x: first + 0.5, y: y + 0.5 }, { x: last + 0.5, y: y + 0.5 })
  }
  return { mask: out, count: bestCount, outline }
}

interface Rectangle {
  centre: Point
  /** Unit vectors: `u` about along the page's x, `v` about along its y (down). */
  u: Point
  v: Point
  halfU: number
  halfV: number
}

/**
 * The smallest rectangle round the points. One of its sides always lies along an edge of their
 * convex hull, so it is enough to try each edge's direction (the idea behind rotating calipers,
 * without the bookkeeping that makes it linear: a hull here has tens of points).
 */
function smallestRectangle(points: readonly Point[]): Rectangle | null {
  const hull = convexHull(points)
  if (hull.length < 3) return null
  let best: Rectangle | null = null
  let bestArea = Infinity
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i]
    const b = hull[(i + 1) % hull.length]
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    if (length === 0) continue
    // Turned to within 45° of the page's own axes, so `u` is the square's top and `v` its left.
    let angle = Math.atan2(b.y - a.y, b.x - a.x)
    while (angle > Math.PI / 4) angle -= Math.PI / 2
    while (angle <= -Math.PI / 4) angle += Math.PI / 2
    const u = { x: Math.cos(angle), y: Math.sin(angle) }
    const v = { x: -u.y, y: u.x }
    let minU = Infinity
    let maxU = -Infinity
    let minV = Infinity
    let maxV = -Infinity
    for (const p of hull) {
      const pu = p.x * u.x + p.y * u.y
      const pv = p.x * v.x + p.y * v.y
      minU = Math.min(minU, pu)
      maxU = Math.max(maxU, pu)
      minV = Math.min(minV, pv)
      maxV = Math.max(maxV, pv)
    }
    const size = (maxU - minU) * (maxV - minV)
    if (size < bestArea) {
      bestArea = size
      const cu = (minU + maxU) / 2
      const cv = (minV + maxV) / 2
      best = {
        centre: { x: cu * u.x + cv * v.x, y: cu * u.y + cv * v.y },
        u,
        v,
        halfU: (maxU - minU) / 2,
        halfV: (maxV - minV) / 2,
      }
    }
  }
  return best
}

/**
 * The straight line along one side of the square: 0 top, 1 right, 2 bottom, 3 left, each running
 * clockwise. Found by walking in from outside the rectangle, square to the side, at every pixel
 * along its middle seven-tenths, and noting where yarn starts: the side's **outer profile**, which
 * holes in a lacy square cannot reach. A line is fitted through the profile and then moved out
 * until most of the profile is inside it - the edge of a crocheted square is a row of bumps, and
 * a line through the middle of them would cut off the tops of every one.
 */
function edgeLine(mask: Uint8Array, n: number, rect: Rectangle, side: number) {
  const { centre, u, v, halfU, halfV } = rect
  // Outward normal and the direction along the side, clockwise.
  const normals = [
    { x: -v.x, y: -v.y },
    u,
    v,
    { x: -u.x, y: -u.y },
  ]
  const outward = normals[side]
  const along = normals[(side + 1) % 4]
  const reach = side % 2 === 0 ? halfV : halfU
  const length = side % 2 === 0 ? halfU : halfV
  const isYarn = (p: Point) => {
    const x = Math.floor(p.x)
    const y = Math.floor(p.y)
    return x >= 0 && y >= 0 && x < n && y < n && mask[y * n + x] === 1
  }

  const profile: Point[] = []
  for (let s = -length * 0.7; s <= length * 0.7; s += 1) {
    const base = { x: centre.x + along.x * s, y: centre.y + along.y * s }
    // From just outside the rectangle inwards, a quarter of the way to the centre at most.
    for (let d = reach + 2; d >= reach * 0.75; d -= 0.5) {
      const p = { x: base.x + outward.x * d, y: base.y + outward.y * d }
      if (isYarn(p)) {
        profile.push(p)
        break
      }
    }
  }
  const line = fitLine(profile)
  if (!line) return null
  const offsets = profile
    .map((p) => (p.x - line.point.x) * outward.x + (p.y - line.point.y) * outward.y)
    .sort((a, b) => a - b)
  const out = offsets[Math.floor(offsets.length * 0.8)]
  // The fitted direction may point either way; the corners are found by intersecting, which does not mind.
  return { point: { x: line.point.x + outward.x * out, y: line.point.y + outward.y * out }, direction: line.direction }
}

export interface PhotoPageReading {
  /** Why the page was not found, or null if it was. */
  pageProblem: string | null
  /** Where to start the corners: the square's, or the frame's if the square was not found, or null with no page. */
  quad: Quad | null
  squareFound: boolean
  shading: ShadingResult | null
}

/** Everything the editor wants from a photo, in one call. */
export function readPhotoPage(pixels: Pixels): PhotoPageReading {
  const found = findPage(pixels)
  if (!found.ok) return { pageProblem: found.reason, quad: null, squareFound: false, shading: null }
  const shading = pageShading(pixels, found.page.photoFromPage, found.page.pageFromPhoto)
  const square = findSquare(pixels, found.page, shading)
  return { pageProblem: null, quad: square ?? windowQuad(found.page), squareFound: square !== null, shading }
}
