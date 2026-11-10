import { describe, expect, it } from 'vitest'
import {
  BLACK_TARGET,
  clampPoint,
  defaultQuad,
  homography,
  levels,
  linearToSrgb,
  project,
  quadProblem,
  quadSide,
  sampleDisc,
  sampleRadius,
  srgbToLinear,
  warpToSquare,
  WHITE_TARGET,
  withCorner,
} from '../image'
import type { ChannelLuts, Pixels, Point, Quad, Rgb } from '../image'

/** A picture made by asking a function for each pixel's colour. */
function picture(width: number, height: number, colour: (x: number, y: number) => readonly [number, number, number]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = colour(x, y)
      data.set([r, g, b, 255], (y * width + x) * 4)
    }
  }
  return { data, width, height }
}

const pixelAt = (data: Uint8ClampedArray, size: number, x: number, y: number): number[] => [
  ...data.subarray((y * size + x) * 4, (y * size + x) * 4 + 3),
]

const rect = (left: number, top: number, right: number, bottom: number): Quad => [
  { x: left, y: top },
  { x: right, y: top },
  { x: right, y: bottom },
  { x: left, y: bottom },
]

/** A square seen from below and to one side: the far edge shorter, nothing parallel. */
const TILTED: Quad = [
  { x: 60, y: 40 },
  { x: 210, y: 55 },
  { x: 240, y: 230 },
  { x: 20, y: 200 },
]

describe('quad', () => {
  it('starts as a square inside the picture that can be used as it is', () => {
    const quad = defaultQuad(400, 300)
    expect(quadProblem(quad)).toBeNull()
    expect(quad[0]).toEqual({ x: 80, y: 30 })
    expect(quad[2]).toEqual({ x: 320, y: 270 })
    expect(quadSide(quad)).toBe(240)
  })

  it('accepts a square seen at an angle', () => {
    expect(quadProblem(TILTED)).toBeNull()
  })

  it('refuses a corner pushed inside the others', () => {
    expect(quadProblem(withCorner(TILTED, 2, { x: 110, y: 110 }))).toMatch(/crossed over/)
  })

  it('refuses two corners swapped, which is a bow tie', () => {
    const [tl, tr, br, bl] = TILTED
    expect(quadProblem([tl, tr, bl, br])).toMatch(/crossed over/)
  })

  it('refuses the corners in mirror order, which would store the photo back to front', () => {
    const [tl, tr, br, bl] = TILTED
    expect(quadProblem([tr, tl, bl, br])).toMatch(/crossed over/)
  })

  it('refuses three corners in a line, where there is a triangle and no square', () => {
    expect(quadProblem([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 200, y: 1 }, { x: 0, y: 100 }])).toMatch(/crossed over/)
  })

  it('refuses corners dropped on top of each other', () => {
    expect(quadProblem(withCorner(TILTED, 1, { x: 65, y: 45 }))).toMatch(/too close/)
  })

  it('sizes the result by the longest edge as photographed', () => {
    expect(quadSide(rect(10, 10, 110, 60))).toBe(100)
    expect(quadSide(TILTED)).toBe(Math.round(Math.hypot(220, 30)))
  })

  it('keeps a dragged corner on the picture', () => {
    expect(clampPoint({ x: -5, y: 320 }, 400, 300)).toEqual({ x: 0, y: 300 })
    expect(clampPoint({ x: 12.5, y: 7 }, 400, 300)).toEqual({ x: 12.5, y: 7 })
  })
})

describe('homography', () => {
  const unit = rect(0, 0, 1, 1)
  const near = (a: Point, b: Point) => {
    expect(a.x).toBeCloseTo(b.x, 6)
    expect(a.y).toBeCloseTo(b.y, 6)
  }

  it('takes each corner to its own corner', () => {
    const h = homography(unit, TILTED)!
    unit.forEach((corner, i) => near(project(h, corner), TILTED[i]))
  })

  it('is the identity between a shape and itself', () => {
    const h = homography(TILTED, TILTED)!
    near(project(h, { x: 123, y: 77 }), { x: 123, y: 77 })
  })

  it('takes the centre to where the diagonals cross, not to the average of the corners', () => {
    // The difference between a perspective map and an affine one, in one point: lines stay lines,
    // so the crossing of the diagonals is kept. Midpoints are not.
    const [a, b, c, d] = TILTED
    const t = ((d.x - a.x) * (b.y - d.y) - (d.y - a.y) * (b.x - d.x)) / ((c.x - a.x) * (b.y - d.y) - (c.y - a.y) * (b.x - d.x))
    const crossing = { x: a.x + t * (c.x - a.x), y: a.y + t * (c.y - a.y) }
    const centre = project(homography(unit, TILTED)!, { x: 0.5, y: 0.5 })
    near(centre, crossing)
    const average = { x: (a.x + b.x + c.x + d.x) / 4, y: (a.y + b.y + c.y + d.y) / 4 }
    expect(Math.hypot(centre.x - average.x, centre.y - average.y)).toBeGreaterThan(1)
  })

  it('undoes itself when the two shapes are swapped', () => {
    const there = homography(unit, TILTED)!
    const back = homography(TILTED, unit)!
    near(project(back, project(there, { x: 0.3, y: 0.8 })), { x: 0.3, y: 0.8 })
  })

  it('has no answer for three corners in a line', () => {
    expect(homography(unit, [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 100 }])).toBeNull()
  })
})

describe('warp to a square', () => {
  const gradient = picture(8, 8, (x, y) => [x * 30, y * 30, (x + y) * 10])

  it('returns the picture unchanged when the corners are its own', () => {
    expect([...warpToSquare(gradient, rect(0, 0, 8, 8), 8)]).toEqual([...gradient.data])
  })

  it('crops to an upright rectangle exactly', () => {
    const out = warpToSquare(gradient, rect(2, 3, 6, 7), 4)
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        expect(pixelAt(out, 4, x, y)).toEqual([(x + 2) * 30, (y + 3) * 30, (x + y + 5) * 10])
      }
    }
  })

  it('mixes neighbouring pixels when it has to shrink, rather than picking one', () => {
    const stripes = picture(4, 4, (x) => (x % 2 === 0 ? [0, 0, 0] : [200, 200, 200]))
    // Each output pixel sits on the line between a black column and a grey one.
    expect(pixelAt(warpToSquare(stripes, rect(0, 0, 4, 4), 2), 2, 0, 0)).toEqual([100, 100, 100])
  })

  it('honours the order of the corners: a quarter turn of them turns the picture', () => {
    const [tl, tr, br, bl] = rect(0, 0, 8, 8)
    const turned = warpToSquare(gradient, [tr, br, bl, tl], 8)
    // The output's top left is now the picture's top right.
    expect(pixelAt(turned, 8, 0, 0)).toEqual(pixelAt(gradient.data, 8, 7, 0))
    expect(pixelAt(turned, 8, 7, 0)).toEqual(pixelAt(gradient.data, 8, 7, 7))
  })

  it('straightens a chequerboard photographed at an angle', () => {
    // Draw the "photograph" with the forward map - for each of its pixels, which cell of a 4×4
    // board is it looking at? - then ask the warp to recover the board.
    const cells = 4
    const toBoard = homography(TILTED, rect(0, 0, 1, 1))!
    const dark = (u: number, v: number) => (Math.floor(u * cells) + Math.floor(v * cells)) % 2 === 0
    const photo = picture(260, 260, (x, y) => {
      const { x: u, y: v } = project(toBoard, { x: x + 0.5, y: y + 0.5 })
      if (u < 0 || u >= 1 || v < 0 || v >= 1) return [128, 128, 128]
      return dark(u, v) ? [20, 20, 20] : [230, 230, 230]
    })

    const size = 64
    const out = warpToSquare(photo, TILTED, size)
    const cell = size / cells
    for (let row = 0; row < cells; row++) {
      for (let col = 0; col < cells; col++) {
        const expected = dark((col + 0.5) / cells, (row + 0.5) / cells) ? 20 : 230
        // The middle of every cell, and a point well inside each of its corners.
        for (const [dx, dy] of [[0.5, 0.5], [0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]]) {
          const [r] = pixelAt(out, size, Math.floor((col + dx) * cell), Math.floor((row + dy) * cell))
          expect(r).toBe(expected)
        }
      }
    }
    // None of the grey around the board came through, right up to the edge.
    for (let i = 0; i < size; i++) {
      for (const [x, y] of [[i, 0], [i, size - 1], [0, i], [size - 1, i]]) {
        expect(pixelAt(out, size, x, y)[0]).not.toBe(128)
      }
    }
  })

  it('applies a colour table to each channel as it writes', () => {
    const invert = Uint8Array.from({ length: 256 }, (_, i) => 255 - i)
    const same = Uint8Array.from({ length: 256 }, (_, i) => i)
    const luts: ChannelLuts = [invert, same, invert]
    const out = warpToSquare(gradient, rect(0, 0, 8, 8), 8, luts)
    expect(pixelAt(out, 8, 3, 2)).toEqual([255 - 90, 60, 255 - 50])
  })

  it('is always opaque, and reads the edge pixel for a corner on the very edge', () => {
    const out = warpToSquare(gradient, rect(6, 6, 8, 8), 6)
    for (let i = 3; i < out.length; i += 4) expect(out[i]).toBe(255)
    expect(pixelAt(out, 6, 5, 5)).toEqual(pixelAt(gradient.data, 8, 7, 7))
  })

  it('refuses corners that make no shape', () => {
    expect(() => warpToSquare(gradient, [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 8, y: 0 }, { x: 0, y: 8 }], 8)).toThrow(
      /straightened/,
    )
  })
})

describe('levels', () => {
  /** What a camera records of a surface reflecting `reflectance` of the light, between the two dots. */
  const seen = (black: Rgb, white: Rgb, reflectance: number): number[] =>
    black.map((b, channel) => linearToSrgb(b + reflectance * (white[channel] - b)))

  it('converts to linear light and back without losing a byte', () => {
    for (let byte = 0; byte < 256; byte++) expect(linearToSrgb(srgbToLinear(byte))).toBe(byte)
    // Half the light is not half the number: this is the reason the conversion exists.
    expect(linearToSrgb(0.5)).toBe(188)
  })

  it('reads a patch as the mean of its light, not of its bytes', () => {
    const chequer = picture(40, 40, (x, y) => ((x + y) % 2 === 0 ? [0, 0, 0] : [255, 255, 255]))
    const [r, g, b] = sampleDisc(chequer, { x: 20, y: 20 }, 6)
    expect(r).toBeCloseTo(0.5, 1)
    expect(g).toBe(r)
    expect(b).toBe(r)
  })

  it('reads only the patch under the marker, and stays on the picture at its edge', () => {
    const halves = picture(40, 40, (x) => (x < 20 ? [200, 100, 50] : [0, 0, 0]))
    const expected = [200, 100, 50].map(srgbToLinear)
    sampleDisc(halves, { x: 8, y: 20 }, 5).forEach((v, i) => expect(v).toBeCloseTo(expected[i], 10))
    sampleDisc(halves, { x: 0, y: 0 }, 5).forEach((v, i) => expect(v).toBeCloseTo(expected[i], 10))
    sampleDisc(halves, { x: 40, y: 40 }, 5).forEach((v) => expect(v).toBe(0))
  })

  it('scales the patch with the picture', () => {
    expect(sampleRadius(2048, 1536)).toBe(13)
    expect(sampleRadius(200, 100)).toBe(3)
  })

  it('sends the white dot and the black dot to the same two values in every photo', () => {
    // Warm light and a lifted black: the white dot came out orange, the black dot brownish.
    const white: Rgb = [srgbToLinear(230), srgbToLinear(200), srgbToLinear(150)]
    const black: Rgb = [srgbToLinear(48), srgbToLinear(40), srgbToLinear(30)]
    const result = levels(black, white)
    if (!result.ok) throw new Error(result.reason)
    expect([result.luts[0][230], result.luts[1][200], result.luts[2][150]]).toEqual([WHITE_TARGET, WHITE_TARGET, WHITE_TARGET])
    expect([result.luts[0][48], result.luts[1][40], result.luts[2][30]]).toEqual([BLACK_TARGET, BLACK_TARGET, BLACK_TARGET])
  })

  it('takes the tint off everything in between: a grey under warm light comes out grey', () => {
    const white: Rgb = [srgbToLinear(230), srgbToLinear(200), srgbToLinear(150)]
    const black: Rgb = [srgbToLinear(48), srgbToLinear(40), srgbToLinear(30)]
    const result = levels(black, white)
    if (!result.ok) throw new Error(result.reason)
    for (const reflectance of [0.1, 0.25, 0.5, 0.75]) {
      const [r, g, b] = seen(black, white, reflectance).map((byte, channel) => result.luts[channel][byte])
      // Within the rounding of a byte in and a byte out.
      expect(Math.abs(r - g)).toBeLessThanOrEqual(3)
      expect(Math.abs(g - b)).toBeLessThanOrEqual(3)
    }
  })

  it('never reverses the order of two brightnesses, and clips rather than wraps beyond the dots', () => {
    const result = levels([0.02, 0.02, 0.02], [0.6, 0.6, 0.6])
    if (!result.ok) throw new Error(result.reason)
    const lut = result.luts[0]
    for (let byte = 1; byte < 256; byte++) expect(lut[byte]).toBeGreaterThanOrEqual(lut[byte - 1])
    expect(lut[0]).toBeLessThan(BLACK_TARGET)
    expect(lut[255]).toBe(255)
  })

  it('leaves a photo that already matches the targets alone', () => {
    const result = levels(
      [srgbToLinear(BLACK_TARGET), srgbToLinear(BLACK_TARGET), srgbToLinear(BLACK_TARGET)],
      [srgbToLinear(WHITE_TARGET), srgbToLinear(WHITE_TARGET), srgbToLinear(WHITE_TARGET)],
    )
    if (!result.ok) throw new Error(result.reason)
    for (let byte = 0; byte < 256; byte++) expect(result.luts[1][byte]).toBe(byte)
  })

  it('refuses a white dot that has clipped in any channel', () => {
    const result = levels([0.02, 0.02, 0.02], [srgbToLinear(254), srgbToLinear(220), srgbToLinear(200)])
    expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(/too bright/) })
  })

  it('refuses markers that read as nearly the same, or the wrong way round', () => {
    expect(levels([0.3, 0.3, 0.3], [0.35, 0.35, 0.35])).toMatchObject({ ok: false, reason: expect.stringMatching(/nearly the same/) })
    expect(levels([0.6, 0.6, 0.6], [0.02, 0.02, 0.02])).toMatchObject({ ok: false })
    // One channel is enough: a white marker on something red has no blue to measure.
    expect(levels([0.02, 0.02, 0.02], [0.6, 0.6, 0.05])).toMatchObject({ ok: false })
  })
})
