import type { ChannelLuts, Pixels } from './levels'
import { shade } from './shading'
import type { Shading } from './shading'
import type { Point, Quad } from './quad'

/**
 * Straightening a square photographed at an angle.
 *
 * A flat thing seen from any position is related to the same thing seen straight on by a
 * **homography**: a 3×3 matrix applied to (x, y, 1), followed by a division by the third
 * component. That division is perspective - it is what makes the far edge of a square shorter than
 * the near one, which no amount of scaling, rotating and shearing (an affine map, six numbers) can
 * do.
 *
 *     x' = (h0·x + h1·y + h2) / (h6·x + h7·y + 1)
 *     y' = (h3·x + h4·y + h5) / (h6·x + h7·y + 1)
 *
 * Eight unknowns, since the ninth is only an overall scale and is fixed at 1. Each pair of
 * matching points gives two equations, so **four corners determine it exactly** - which is why the
 * editor asks for four and why a fifth would be redundant.
 */

/** Nine numbers, row by row; the last is 1. */
export type Homography = readonly number[]

const UNIT_SQUARE: Quad = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0, y: 1 },
]

/**
 * The homography taking each corner of `from` to the same corner of `to`, or null if there is none
 * (three corners of either in a line).
 *
 * Multiplying the two equations above through by their denominator makes them linear in the
 * unknowns, so this is eight linear equations solved by Gauss-Jordan elimination. Pivoting on the
 * largest entry in each column is not decoration: the rows mix numbers near 1 with products of
 * pixel coordinates in the millions, and dividing by a small pivot would lose most of the digits.
 */
export function homography(from: Quad, to: Quad): Homography | null {
  const rows: number[][] = []
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i]
    const { x: u, y: v } = to[i]
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u])
    rows.push([0, 0, 0, x, y, 1, -v * x, -v * y, v])
  }

  for (let col = 0; col < 8; col++) {
    let pivot = col
    for (let row = col + 1; row < 8; row++) {
      if (Math.abs(rows[row][col]) > Math.abs(rows[pivot][col])) pivot = row
    }
    if (Math.abs(rows[pivot][col]) < 1e-9) return null
    ;[rows[col], rows[pivot]] = [rows[pivot], rows[col]]
    for (let row = 0; row < 8; row++) {
      if (row === col) continue
      const factor = rows[row][col] / rows[col][col]
      if (factor === 0) continue
      for (let k = col; k < 9; k++) rows[row][k] -= factor * rows[col][k]
    }
  }
  const h = [...rows.map((row, i) => row[8] / row[i]), 1]

  // Multiplying through by the denominator has a price: corners that would send one of their
  // number to infinity (three of `to` in a line) satisfy the multiplied equations as 0 = 0, and
  // the elimination above returns an answer for them. So the answer is checked the way it will be
  // used. NaN fails the comparison, which is the wanted result.
  const scale = Math.max(1, ...to.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y))))
  for (let i = 0; i < 4; i++) {
    const landed = project(h, from[i])
    if (!(Math.abs(landed.x - to[i].x) <= scale * 1e-6 && Math.abs(landed.y - to[i].y) <= scale * 1e-6)) return null
  }
  return h
}

/**
 * The homography that best takes each of `from` to the same-numbered point of `to`, for four or
 * more pairs, or null if the points do not pin one down.
 *
 * Four pairs determine a homography exactly, and `homography` above solves for it. The photo page
 * gives sixteen - four corners of each of four markers - and each is a little off, by the pixel or
 * so a corner can be found to. Sixteen slightly wrong equations for eight unknowns have no exact
 * answer, so this finds the one that is wrong by least overall (**least squares**), solving the
 * eight **normal equations** with the same elimination. More points than unknowns is what lets the
 * errors average out instead of passing straight into the result.
 *
 * Both sets are first moved to centre on the origin and scaled to about 1 (Hartley's
 * normalisation). The normal equations square every number in them, and squared pixel coordinates
 * in the millions beside ones would leave the elimination with few digits to work with.
 */
export function fitHomography(from: readonly Point[], to: readonly Point[]): Homography | null {
  if (from.length !== to.length || from.length < 4) return null
  if (from.length === 4) return homography(from as unknown as Quad, to as unknown as Quad)

  const tFrom = normaliser(from)
  const tTo = normaliser(to)
  const a = from.map((p) => project(tFrom, p))
  const b = to.map((p) => project(tTo, p))

  // Accumulate AᵀA and Aᵀy directly, two rows of A per pair.
  const ata = Array.from({ length: 8 }, () => new Array<number>(9).fill(0))
  const add = (row: readonly number[], rhs: number) => {
    for (let i = 0; i < 8; i++) {
      if (row[i] === 0) continue
      for (let j = 0; j < 8; j++) ata[i][j] += row[i] * row[j]
      ata[i][8] += row[i] * rhs
    }
  }
  for (let i = 0; i < a.length; i++) {
    const { x, y } = a[i]
    const { x: u, y: v } = b[i]
    add([x, y, 1, 0, 0, 0, -u * x, -u * y], u)
    add([0, 0, 0, x, y, 1, -v * x, -v * y], v)
  }
  const solved = solve8(ata)
  if (!solved) return null
  const h = multiply(invert(tTo)!, multiply([...solved, 1], tFrom))
  return h[8] === 0 ? null : h.map((value) => value / h[8])
}

/** Gauss-Jordan elimination with partial pivoting on an 8 × 9 augmented matrix, in place. */
function solve8(rows: number[][]): number[] | null {
  for (let col = 0; col < 8; col++) {
    let pivot = col
    for (let row = col + 1; row < 8; row++) {
      if (Math.abs(rows[row][col]) > Math.abs(rows[pivot][col])) pivot = row
    }
    if (Math.abs(rows[pivot][col]) < 1e-12) return null
    ;[rows[col], rows[pivot]] = [rows[pivot], rows[col]]
    for (let row = 0; row < 8; row++) {
      if (row === col) continue
      const factor = rows[row][col] / rows[col][col]
      if (factor === 0) continue
      for (let k = col; k < 9; k++) rows[row][k] -= factor * rows[col][k]
    }
  }
  return rows.map((row, i) => row[8] / row[i])
}

/** Translate the points' centre to the origin and scale their mean distance from it to √2. */
function normaliser(points: readonly Point[]): Homography {
  const cx = points.reduce((sum, p) => sum + p.x, 0) / points.length
  const cy = points.reduce((sum, p) => sum + p.y, 0) / points.length
  const spread = points.reduce((sum, p) => sum + Math.hypot(p.x - cx, p.y - cy), 0) / points.length
  const s = spread > 0 ? Math.SQRT2 / spread : 1
  return [s, 0, -s * cx, 0, s, -s * cy, 0, 0, 1]
}

/** The matrix product `a · b`: apply `b`, then `a`. */
export function multiply(a: Homography, b: Homography): Homography {
  const out = new Array<number>(9)
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      out[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]
    }
  }
  return out
}

/** The homography that undoes `h`, scaled so its last number is 1, or null if `h` flattens the plane. */
export function invert(h: Homography): Homography | null {
  const [a, b, c, d, e, f, g, i, j] = h
  const co = [e * j - f * i, c * i - b * j, b * f - c * e, f * g - d * j, a * j - c * g, c * d - a * f, d * i - e * g, b * g - a * i, a * e - b * d]
  const det = a * co[0] + b * co[3] + c * co[6]
  if (Math.abs(det) < 1e-15) return null
  const last = co[8] / det
  if (Math.abs(last) < 1e-15) return co.map((value) => value / det)
  return co.map((value) => value / det / last)
}

export function project(h: Homography, point: Point): Point {
  const w = h[6] * point.x + h[7] * point.y + h[8]
  return {
    x: (h[0] * point.x + h[1] * point.y + h[2]) / w,
    y: (h[3] * point.x + h[4] * point.y + h[5]) / w,
  }
}

/**
 * The part of `source` inside `quad`, pulled straight into a `size` × `size` square. Returns RGBA
 * bytes, opaque.
 *
 * The loop runs over the **output** and asks, for each pixel, where in the photo it comes from -
 * the map goes from the square to the quad, backwards from the way the sentence above reads. Going
 * forwards (each photo pixel pushed to where it lands) leaves holes wherever the picture is
 * stretched and piles pixels up where it is squeezed. Going backwards, every output pixel is
 * written exactly once.
 *
 * Where it comes from is almost never the middle of a source pixel, so the value is a weighted mix
 * of the four around it (bilinear interpolation). Taking the nearest one instead puts steps along
 * every slanted edge of the yarn.
 *
 * `luts`, if given, is applied to each pixel as it is written: colour correction costs no second
 * pass over the picture. So is `shading`, the photo page's correction, which differs from place to
 * place and so needs to know where on the page each pixel is: the output square to the photo is
 * one homography and the photo to the page another, and their product takes the output straight to
 * the page, stepped along each row the same way as the first. Given both, `shading` is used.
 */
export function warpToSquare(
  source: Pixels,
  quad: Quad,
  size: number,
  luts?: ChannelLuts,
  shading?: Shading,
): Uint8ClampedArray<ArrayBuffer> {
  // From the unit square rather than from 0..size: the equations are better conditioned with
  // ones in them than with thousands, and the same matrix then serves any output size.
  const h = homography(UNIT_SQUARE, quad)
  if (!h) throw new Error('Those four corners do not make a shape that can be straightened.')

  const { data, width, height } = source
  const maxX = width - 1
  const maxY = height - 1
  const out = new Uint8ClampedArray(size * size * 4)
  const step = 1 / size
  const g = shading ? multiply(shading.pageFromPhoto, h) : null

  for (let row = 0; row < size; row++) {
    // Pixel centres, so the square's edge falls on the quad's edge and not half a pixel inside.
    const v = (row + 0.5) * step
    // Along a row only x changes, and each of the three sums changes by a constant.
    let nx = h[0] * 0.5 * step + h[1] * v + h[2]
    let ny = h[3] * 0.5 * step + h[4] * v + h[5]
    let w = h[6] * 0.5 * step + h[7] * v + h[8]
    const dnx = h[0] * step
    const dny = h[3] * step
    const dw = h[6] * step
    let gx = g ? g[0] * 0.5 * step + g[1] * v + g[2] : 0
    let gy = g ? g[3] * 0.5 * step + g[4] * v + g[5] : 0
    let gw = g ? g[6] * 0.5 * step + g[7] * v + g[8] : 1
    const dgx = g ? g[0] * step : 0
    const dgy = g ? g[3] * step : 0
    const dgw = g ? g[6] * step : 0
    let at = row * size * 4

    for (
      let col = 0;
      col < size;
      col++, nx += dnx, ny += dny, w += dw, gx += dgx, gy += dgy, gw += dgw, at += 4
    ) {
      // Back from "position in the picture" to "index of a pixel", whose centre is half in.
      const sx = Math.min(Math.max(nx / w - 0.5, 0), maxX)
      const sy = Math.min(Math.max(ny / w - 0.5, 0), maxY)
      const x0 = Math.floor(sx)
      const y0 = Math.floor(sy)
      const x1 = Math.min(x0 + 1, maxX)
      const y1 = Math.min(y0 + 1, maxY)
      const fx = sx - x0
      const fy = sy - y0
      const a = (y0 * width + x0) * 4
      const b = (y0 * width + x1) * 4
      const c = (y1 * width + x0) * 4
      const d = (y1 * width + x1) * 4
      const wa = (1 - fx) * (1 - fy)
      const wb = fx * (1 - fy)
      const wc = (1 - fx) * fy
      const wd = fx * fy

      for (let channel = 0; channel < 3; channel++) {
        const value = data[a + channel] * wa + data[b + channel] * wb + data[c + channel] * wc + data[d + channel] * wd
        out[at + channel] = shading
          ? shade(shading, channel, Math.round(value), gx / gw, gy / gw)
          : luts
            ? luts[channel][Math.round(value)]
            : value
      }
      out[at + 3] = 255
    }
  }
  return out
}
