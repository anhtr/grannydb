import { describe, expect, it } from 'vitest'
import {
  findMarkers,
  findPage,
  findSquare,
  fitHomography,
  homography,
  invert,
  linearToSrgb,
  multiply,
  pageShading,
  project,
  readPhotoPage,
  srgbToLinear,
  warpToSquare,
  BLACK_TARGET,
  WHITE_TARGET,
} from '../image'
import type { Homography, Pixels, Point, Quad } from '../image'
import { MARKER_CELL, MARKER_CELLS, MARKERS, PAGE_HEIGHT, PAGE_WIDTH, PATCH_SIZE, PATCHES, WINDOW } from '../image/page'

/**
 * The photo page, photographed by arithmetic.
 *
 * A page is described as a reflectance at every point (what fraction of each colour of light it
 * sends back), lit by a lamp that is brighter at one side than the other and tinted, seen through
 * a homography standing in for a camera held at an angle, with a little haze added and the result
 * gamma-encoded and dithered with noise. Every number the correction is supposed to recover is then
 * known exactly, which no real photo offers.
 */

type Rgb = [number, number, number]

const PAPER: Rgb = [0.86, 0.86, 0.83]
/** What black ink sends back, as a fraction of the paper under it. */
const INK = 0.045

/** Black ink at strength k, as a printer that spreads its dots would lay it: darker than k says. */
const grey = (k: number): number => INK + (1 - INK) * (1 - k) ** 1.6

interface Square {
  /** Corners on the page, in inches, clockwise from top left. */
  corners: Quad
  colour: Rgb
  /** A disc of this colour in the middle, for checking that greys come out grey. */
  centre: Rgb
  /** Stitches: brightness that varies on a short scale. */
  textured: boolean
}

const RED: Rgb = [0.42, 0.07, 0.06]
const MID_GREY: Rgb = [0.25, 0.25, 0.25]
const CREAM: Rgb = [0.8, 0.76, 0.66]

function squareAt(cx: number, cy: number, side: number, turn: number, skew = 0): Quad {
  const c = Math.cos(turn)
  const s = Math.sin(turn)
  const half = side / 2
  // A little wider at the bottom than the top when skewed: the person's squares are not exact.
  const local = [
    [-half + skew, -half],
    [half - skew, -half],
    [half + skew, half],
    [-half - skew, half],
  ]
  return local.map(([x, y]) => ({ x: cx + x * c - y * s, y: cy + x * s + y * c })) as unknown as Quad
}

function inside(quad: Quad, p: Point): boolean {
  for (let i = 0; i < 4; i++) {
    const a = quad[i]
    const b = quad[(i + 1) % 4]
    if ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x) < 0) return false
  }
  return true
}

/** Reflectance of the page at (x, y) inches, or null off the sheet. */
function reflectance(x: number, y: number, square: Square | null, covered: number | null): Rgb | null {
  if (x < 0 || y < 0 || x > PAGE_WIDTH || y > PAGE_HEIGHT) return null
  const paper = (f: number): Rgb => [PAPER[0] * f, PAPER[1] * f, PAPER[2] * f]

  if (square && inside(square.corners, { x, y })) {
    const centre = {
      x: (square.corners[0].x + square.corners[2].x) / 2,
      y: (square.corners[0].y + square.corners[2].y) / 2,
    }
    const base = Math.hypot(x - centre.x, y - centre.y) < 0.6 ? square.centre : square.colour
    const stitch = square.textured ? 0.7 + 0.3 * Math.sin(x * 40) * Math.sin(y * 40) : 1
    return [base[0] * stitch, base[1] * stitch, base[2] * stitch]
  }

  for (const marker of MARKERS) {
    const u = (x - marker.x) / MARKER_CELL
    const v = (y - marker.y) / MARKER_CELL
    if (u < 0 || v < 0 || u >= MARKER_CELLS || v >= MARKER_CELLS) continue
    // A thumb over this marker: skin, not ink.
    if (marker.id === covered) return [0.6, 0.4, 0.3]
    const col = Math.floor(u)
    const row = Math.floor(v)
    const border = row === 0 || col === 0 || row === MARKER_CELLS - 1 || col === MARKER_CELLS - 1
    const black = border || marker.code[row - 1][col - 1] === '1'
    return paper(black ? INK : 1)
  }

  for (const patch of PATCHES) {
    if (Math.abs(x - patch.x) > PATCH_SIZE / 2 || Math.abs(y - patch.y) > PATCH_SIZE / 2) continue
    if (patch.kind === 'grey') return paper(grey(patch.cmyk[3]))
    const [c, m, yy] = patch.cmyk
    return [PAPER[0] * (1 - 0.8 * c), PAPER[1] * (1 - 0.8 * m), PAPER[2] * (1 - 0.8 * yy)]
  }

  // The frame's outline: a hairline of mid grey.
  const { x: wx, y: wy, size } = WINDOW
  const onX = Math.abs(x - wx) < 0.008 || Math.abs(x - wx - size) < 0.008
  const onY = Math.abs(y - wy) < 0.008 || Math.abs(y - wy - size) < 0.008
  if ((onX && y > wy - 0.01 && y < wy + size + 0.01) || (onY && x > wx - 0.01 && x < wx + size + 0.01)) return paper(0.5)

  // Lines of text in the title and the instructions, as dark dashes.
  if ((y > 0.8 && y < 1.6) || (y > 9.4 && y < 10.3)) {
    if (x > 2 && x < 6.5 && y % 0.25 < 0.1 && x % 0.11 < 0.07) return paper(0.15)
  }

  // A soft shadow just right of and below the square.
  if (square) {
    const shifted = { x: x - 0.06, y: y - 0.06 }
    if (inside(square.corners, shifted)) return paper(0.85)
  }
  return paper(1)
}

interface Light {
  tint: Rgb
  /** Brightness across the page, from left to right and top to bottom. */
  slopeX: number
  slopeY: number
  /** Haze, added in linear light. */
  flare: number
}

const LAMP: Light = { tint: [1.05, 0.9, 0.62], slopeX: -0.3, slopeY: 0.12, flare: 0.012 }
const WINDOW_LIGHT: Light = { tint: [0.78, 0.86, 1.0], slopeX: 0.2, slopeY: -0.15, flare: 0.006 }

/** Deterministic noise, so a failing test fails the same way twice. */
function noise(seed: number): () => number {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32 - 0.5
  }
}

/** Rendering is most of this file's run time, and several tests photograph the same scene. */
const shots = new Map<string, Pixels>()

function photograph(...args: Parameters<typeof render>): Pixels {
  const key = JSON.stringify(args)
  let shot = shots.get(key)
  if (!shot) shots.set(key, (shot = render(...args)))
  return shot
}

function render(
  width: number,
  height: number,
  photoFromPage: Homography,
  light: Light,
  square: Square | null,
  covered: number | null = null,
): Pixels {
  const pageFromPhoto = invert(photoFromPage)!
  const data = new Uint8ClampedArray(width * height * 4)
  const random = noise(7)
  const table: Rgb = [0.18, 0.12, 0.08]
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const sum = [0, 0, 0]
      // Four samples a pixel, so edges come out as a real camera's do: in between.
      for (const [dx, dy] of [
        [0.25, 0.25],
        [0.75, 0.25],
        [0.25, 0.75],
        [0.75, 0.75],
      ]) {
        const at = project(pageFromPhoto, { x: px + dx, y: py + dy })
        const r = reflectance(at.x, at.y, square, covered) ?? table
        const fall = 1 + light.slopeX * (at.x / PAGE_WIDTH - 0.5) + light.slopeY * (at.y / PAGE_HEIGHT - 0.5)
        for (let c = 0; c < 3; c++) sum[c] += r[c] * light.tint[c] * fall * 0.72 + light.flare
      }
      const i = (py * width + px) * 4
      for (let c = 0; c < 3; c++) data[i + c] = linearToSrgb(sum[c] / 4) + Math.round(random() * 3)
      data[i + 3] = 255
    }
  }
  return { data, width, height }
}

const PAGE_CORNERS: Quad = [
  { x: 0, y: 0 },
  { x: PAGE_WIDTH, y: 0 },
  { x: PAGE_WIDTH, y: PAGE_HEIGHT },
  { x: 0, y: PAGE_HEIGHT },
]

/**
 * The photos are small - about 80 pixels to the inch, a page across 700 pixels - to keep the tests
 * quick. A phone's working copy has two to three times that, which only makes every step easier.
 */
const SCALE = 0.75
const camera = (...corners: [number, number][]) =>
  homography(PAGE_CORNERS, corners.map(([x, y]) => ({ x: x * SCALE, y: y * SCALE })) as unknown as Quad)!

/** A camera above the page, a little to one side and tilted: nothing parallel. */
const TILTED = camera([90, 70], [830, 95], [880, 1080], [40, 1040])

/** The same page upside down in the frame, seen from the other side. */
const UPSIDE_DOWN = camera([860, 1060], [70, 1090], [110, 60], [840, 90])

const W = Math.round(940 * SCALE)
const H = Math.round(1150 * SCALE)

const SQUARE: Square = {
  corners: squareAt(WINDOW.x + WINDOW.size / 2 + 0.15, WINDOW.y + WINDOW.size / 2 - 0.1, 4.05, 0.12, 0.08),
  colour: RED,
  centre: MID_GREY,
  textured: false,
}

/** How far the found corners are from the true ones, in inches on the page. */
function cornerError(found: Quad, truth: Quad, photoFromPage: Homography): number {
  const back = invert(photoFromPage)!
  return Math.max(...found.map((p, i) => {
    const q = project(back, p)
    return Math.hypot(q.x - truth[i].x, q.y - truth[i].y)
  }))
}

/** The mean colour of the middle of a straightened square, as bytes, from linear means. */
function meanAt(rgba: Uint8ClampedArray, size: number, cx: number, cy: number, r: number): number[] {
  const sum = [0, 0, 0]
  let n = 0
  for (let y = Math.round(cy - r); y <= Math.round(cy + r); y++) {
    for (let x = Math.round(cx - r); x <= Math.round(cx + r); x++) {
      for (let c = 0; c < 3; c++) sum[c] += srgbToLinear(rgba[(y * size + x) * 4 + c])
      n++
    }
  }
  return sum.map((s) => linearToSrgb(s / n))
}

/** What the correction should turn a reflectance into: paper to white, black ink to black, straight between. */
function expected(colour: Rgb): number[] {
  const black = INK
  return colour.map((v, c) => {
    const relative = v / PAPER[c]
    return linearToSrgb(
      srgbToLinear(BLACK_TARGET) + ((relative - black) / (1 - black)) * (srgbToLinear(WHITE_TARGET) - srgbToLinear(BLACK_TARGET)),
    )
  })
}

describe('marker codes', () => {
  const rotate = (code: readonly string[]): string[] =>
    [0, 1, 2, 3].map((row) => [0, 1, 2, 3].map((col) => code[3 - col][row]).join(''))
  const turns = (code: readonly string[]) => {
    const out = [[...code]]
    for (let i = 0; i < 3; i++) out.push(rotate(out[out.length - 1]))
    return out
  }
  const differ = (a: readonly string[], b: readonly string[]) =>
    a.reduce((sum, row, r) => sum + [...row].filter((bit, c) => bit !== b[r][c]).length, 0)

  it('differ from each other in at least seven cells however they are turned', () => {
    for (const a of MARKERS) {
      for (const b of MARKERS) {
        if (a.id >= b.id) continue
        expect(Math.min(...turns(b.code).map((t) => differ(a.code, t)))).toBeGreaterThanOrEqual(7)
      }
    }
  })

  it('cannot be mistaken for themselves turned, so each says which way up the page is', () => {
    for (const marker of MARKERS) {
      for (const turned of turns(marker.code).slice(1)) expect(differ(marker.code, turned)).toBeGreaterThanOrEqual(6)
    }
  })
})

describe('fitHomography', () => {
  it('recovers a homography from many noisy points better than from four', () => {
    const random = noise(3)
    const from: Point[] = []
    for (let i = 0; i < 16; i++) from.push({ x: (i % 4) * 2.5, y: Math.floor(i / 4) * 3.3 })
    const to = from.map((p) => {
      const q = project(TILTED, p)
      return { x: q.x + random() * 1.5, y: q.y + random() * 1.5 }
    })
    const fitted = fitHomography(from, to)!
    const probe = { x: 4.2, y: 5.5 }
    const truth = project(TILTED, probe)
    const got = project(fitted, probe)
    expect(Math.hypot(got.x - truth.x, got.y - truth.y)).toBeLessThan(0.6)
  })

  it('agrees with the exact solution for four points', () => {
    const to = PAGE_CORNERS.map((p) => project(TILTED, p))
    const fitted = fitHomography([...PAGE_CORNERS], to)!
    expect(project(fitted, { x: 3, y: 4 }).x).toBeCloseTo(project(TILTED, { x: 3, y: 4 }).x, 6)
  })
})

describe('the photo page', () => {
  const photo = photograph(W, H, TILTED, LAMP, SQUARE)

  it('finds all four markers, each the right way round', () => {
    const markers = findMarkers(photo)
    expect(markers.map((m) => m.id)).toEqual([0, 1, 2, 3])
    for (const marker of markers) {
      const spec = MARKERS[marker.id]
      const truth = project(TILTED, { x: spec.x, y: spec.y })
      expect(Math.hypot(marker.corners[0].x - truth.x, marker.corners[0].y - truth.y)).toBeLessThan(1.5)
    }
  })

  it('knows where every point of the page is in the photo, to within a pixel', () => {
    const found = findPage(photo)
    expect(found.ok).toBe(true)
    if (!found.ok) return
    for (const p of [{ x: 4.25, y: 5.5 }, { x: WINDOW.x, y: WINDOW.y }, { x: 7.5, y: 10.5 }]) {
      const truth = project(TILTED, p)
      const got = project(found.page.photoFromPage, p)
      expect(Math.hypot(got.x - truth.x, got.y - truth.y)).toBeLessThan(1)
    }
  })

  it('finds the corners of a square that is turned, off centre and not quite square', () => {
    const found = findPage(photo)
    if (!found.ok) throw new Error(found.reason)
    const quad = findSquare(photo, found.page)
    expect(quad).not.toBeNull()
    expect(cornerError(quad!, SQUARE.corners, TILTED)).toBeLessThan(0.05)
  })

  it('finds a pale, textured square by its stitches', () => {
    const square = { ...SQUARE, colour: CREAM, centre: CREAM, textured: true }
    const shot = photograph(W, H, TILTED, LAMP, square)
    const found = findPage(shot)
    if (!found.ok) throw new Error(found.reason)
    const quad = findSquare(shot, found.page, pageShading(shot, found.page.photoFromPage, found.page.pageFromPhoto))
    expect(quad).not.toBeNull()
    expect(cornerError(quad!, square.corners, TILTED)).toBeLessThan(0.06)
  })

  it('reads a page photographed upside down', () => {
    const shot = photograph(W, H, UPSIDE_DOWN, LAMP, SQUARE)
    const reading = readPhotoPage(shot)
    expect(reading.pageProblem).toBeNull()
    expect(reading.squareFound).toBe(true)
    // Top left is still the square's top left on the page, not in the photo.
    expect(cornerError(reading.quad!, SQUARE.corners, UPSIDE_DOWN)).toBeLessThan(0.05)
  })

  it('manages with one marker covered', () => {
    const shot = photograph(W, H, TILTED, LAMP, SQUARE, 2)
    const found = findPage(shot)
    expect(found.ok).toBe(true)
    if (found.ok) expect(found.page.markers.map((m) => m.id)).toEqual([0, 1, 3])
  })

  it('says so when there is no page', () => {
    const blank = photograph(400, 300, homography(PAGE_CORNERS, [
      { x: -2000, y: -2000 },
      { x: -1990, y: -2000 },
      { x: -1990, y: -1990 },
      { x: -2000, y: -1990 },
    ])!, LAMP, null)
    const found = findPage(blank)
    expect(found.ok).toBe(false)
    if (!found.ok) expect(found.reason).toMatch(/No photo page/)
  })

  it('falls back to the frame when there is no square on the page', () => {
    const empty = photograph(W, H, TILTED, LAMP, null)
    const reading = readPhotoPage(empty)
    expect(reading.pageProblem).toBeNull()
    expect(reading.squareFound).toBe(false)
    const frame: Quad = [
      { x: WINDOW.x, y: WINDOW.y },
      { x: WINDOW.x + WINDOW.size, y: WINDOW.y },
      { x: WINDOW.x + WINDOW.size, y: WINDOW.y + WINDOW.size },
      { x: WINDOW.x, y: WINDOW.y + WINDOW.size },
    ]
    expect(cornerError(reading.quad!, frame, TILTED)).toBeLessThan(0.02)
  })
})

describe('colour from the page', () => {
  const size = 160
  const straightened = (light: Light, camera: Homography) => {
    const shot = photograph(W, H, camera, light, SQUARE)
    const reading = readPhotoPage(shot)
    if (!reading.shading?.ok) throw new Error(reading.shading?.reason ?? reading.pageProblem ?? 'no shading')
    return warpToSquare(shot, reading.quad!, size, undefined, reading.shading.shading)
  }
  // The red, away from the grey disc in the middle; and the disc.
  const red = (rgba: Uint8ClampedArray) => meanAt(rgba, size, size * 0.2, size * 0.5, 8)
  const middle = (rgba: Uint8ClampedArray) => meanAt(rgba, size, size / 2, size / 2, 8)

  it('turns a tinted, unevenly lit photo into the colours the page says', () => {
    const rgba = straightened(LAMP, TILTED)
    const want = expected(RED)
    red(rgba).forEach((v, c) => expect(Math.abs(v - want[c])).toBeLessThanOrEqual(4))
    const [r, g, b] = middle(rgba)
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(3)
  })

  it('gives the same colours under a warm lamp and a cool window', () => {
    const warm = red(straightened(LAMP, TILTED))
    const cool = red(straightened(WINDOW_LIGHT, UPSIDE_DOWN))
    warm.forEach((v, c) => expect(Math.abs(v - cool[c])).toBeLessThanOrEqual(3))
  })

  it('reads the patches right on a sheet that is not lying flat', () => {
    // A curled sheet puts the grey row a little off where a flat-page fit expects it. Read there,
    // the black patch came out half paper and every dark colour went to black.
    const shot = photograph(W, H, TILTED, LAMP, SQUARE)
    const found = findPage(shot)
    if (!found.ok) throw new Error(found.reason)
    const quad = findSquare(shot, found.page)!
    const colours = (dx: number, dy: number) => {
      const photoFromPage = multiply(found.page.photoFromPage, [1, 0, dx, 0, 1, dy, 0, 0, 1])
      const shading = pageShading(shot, photoFromPage, invert(photoFromPage)!)
      if (!shading.ok) throw new Error(shading.reason)
      return red(warpToSquare(shot, quad, size, undefined, shading.shading))
    }
    const flat = colours(0, 0)
    for (const [dx, dy] of [[0, 0.14], [0.12, -0.08], [-0.1, 0.1]]) {
      colours(dx, dy).forEach((v, c) => expect(Math.abs(v - flat[c])).toBeLessThanOrEqual(3))
    }
  })

  it('refuses a photo where the paper has burnt out to white', () => {
    const glare: Light = { tint: [1.75, 1.75, 1.75], slopeX: 0, slopeY: 0, flare: 0.05 }
    const shot = photograph(W, H, TILTED, glare, SQUARE)
    const found = findPage(shot)
    if (!found.ok) throw new Error(found.reason)
    const shading = pageShading(shot, found.page.photoFromPage, found.page.pageFromPhoto)
    expect(shading.ok).toBe(false)
    if (!shading.ok) expect(shading.reason).toMatch(/too bright/)
  })
})
