import { project } from './homography'
import type { Homography } from './homography'
import { BLACK_TARGET, linearToSrgb, sampleDisc, srgbToLinear, WHITE_TARGET } from './levels'
import type { Pixels, Rgb } from './levels'
import { PAPER_RADIUS, PAPER_SAMPLES, PATCH_RADIUS, PATCHES } from './page'
import type { Point } from './quad'
import { CURVE_MAX, CURVE_STEPS } from './shading'
import type { Plane, Shading } from './shading'

/**
 * Colour correction from the photo page: the paper for white, the grey row for everything between
 * white and black.
 *
 * It is the two-dot correction of `levels.ts` with two things added, each to fix a way that one
 * fails on a real table under a real lamp.
 *
 * **The light is not the same everywhere.** A lamp to one side lights the near edge of the page
 * a third brighter than the far edge, and a single white dot measures the light at one point. The
 * page has bare paper all round the frame, so the paper is read at thirty points and a plane is
 * fitted through them, per channel: brightness as a function of where on the page. Every pixel is
 * then divided by the plane at its own position. This is **flat-field correction**, the step every
 * scanner and astronomical camera runs before anything else, with the paper as the flat field.
 * A plane and not a curve: thirty noisy points can pin three numbers down, and a curve through
 * them would follow the noise as readily as the light.
 *
 * **A camera does not treat dark and light the same.** Its tone curve is its own, and differs a
 * little between channels, so a photo can be neutral in its highlights and blue in its shadows -
 * which a line per channel, fixed at white and black, cannot undo. The grey row is black ink alone
 * at ten strengths. Its true lightness is unknown (how much a printer spreads its dots is its
 * own), but its *hue* is known: none. So each patch is pulled to neutral at its own brightness,
 * and each channel's correction is a curve through eleven points instead of a line through two.
 *
 * What it does not do is make colours accurate in any absolute sense: that needs patches whose
 * true colours have been measured. See
 * [ADR 0055](../../../docs/adr/0055-page-colour-correction-is-flat-field-and-a-grey-ramp.md).
 */

/** As in `levels.ts`: a white this bright has clipped, and its true level is unknown. */
const CLIPPED = 250
const MIN_SPAN = 0.1
/** A paper reading this far off the plane is a shadow or a stray thread, and is left out of the fit. */
const PAPER_OUTLIER = 0.06

export type ShadingResult = { ok: true; shading: Shading } | { ok: false; reason: string }

/** The mean colour, in linear light, of a disc of the page around `at`, of `radius` inches. */
export function samplePage(pixels: Pixels, photoFromPage: Homography, at: Point, radius: number): Rgb {
  const centre = project(photoFromPage, at)
  // The disc's size in the photo, from where a point `radius` away lands. Close enough to round
  // for the small discs read here, whatever the perspective.
  const edge = project(photoFromPage, { x: at.x + radius, y: at.y })
  const pixelsRadius = Math.max(1, Math.round(Math.hypot(edge.x - centre.x, edge.y - centre.y)))
  return sampleDisc(pixels, centre, pixelsRadius)
}

export function pageShading(pixels: Pixels, photoFromPage: Homography, pageFromPhoto: Homography): ShadingResult {
  const inside = (p: Point) => p.x >= 0 && p.y >= 0 && p.x < pixels.width && p.y < pixels.height

  // The paper, without any reading much darker than the rest: those are under the square or its shadow.
  const paper = PAPER_SAMPLES.filter((at) => inside(project(photoFromPage, at))).map((at) => ({
    at,
    value: samplePage(pixels, photoFromPage, at, PAPER_RADIUS),
  }))
  const brightness = (v: Rgb) => 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]
  const sorted = paper.map((s) => brightness(s.value)).sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0
  let kept = paper.filter((s) => brightness(s.value) > median * 0.75)
  if (kept.length < 8) {
    return { ok: false, reason: 'Too little of the paper around the frame shows. Keep the square inside the frame.' }
  }

  let planes = fitPlanes(kept)
  // Once more without the readings furthest off the first fit.
  const closer = kept.filter((s) => [0, 1, 2].every((c) => Math.abs(s.value[c] / planeAt(planes![c], s.at) - 1) <= PAPER_OUTLIER))
  if (closer.length >= 8 && closer.length < kept.length) {
    kept = closer
    planes = fitPlanes(kept)
  }
  if (!planes || kept.some((s) => [0, 1, 2].some((c) => planeAt(planes![c], s.at) <= 0))) {
    return { ok: false, reason: 'The light on the paper is too uneven to measure.' }
  }
  if (kept.some((s) => s.value.some((v) => linearToSrgb(v) >= CLIPPED))) {
    return {
      ok: false,
      reason: 'The paper is too bright in this photo to measure. Retake it with less light or glare on the page.',
    }
  }

  // The grey row, lightest first, each divided by the paper at its own place: 1 is the paper.
  const greys = PATCHES.filter((patch) => patch.kind === 'grey')
    .sort((a, b) => a.cmyk[3] - b.cmyk[3])
    .map((patch) => {
      const at = { x: patch.x, y: patch.y }
      const value = samplePage(pixels, photoFromPage, at, PATCH_RADIUS)
      return {
        k: patch.cmyk[3],
        raw: value,
        relative: [0, 1, 2].map((c) => value[c] / planeAt(planes![c], at)) as unknown as Rgb,
        visible: inside(project(photoFromPage, at)),
      }
    })
    .filter((patch) => patch.visible)

  const black = greys.find((patch) => patch.k === 1)
  if (!black) return { ok: false, reason: 'The black patch is not in the photo. Keep the whole page in view.' }
  const blackAt = PATCHES.find((patch) => patch.kind === 'grey' && patch.cmyk[3] === 1)!
  if ([0, 1, 2].some((c) => planeAt(planes![c], blackAt) - black.raw[c] < MIN_SPAN)) {
    return { ok: false, reason: 'The paper and the black patch read as nearly the same. Retake it in more light.' }
  }

  // Each patch has to be darker than the one before it in every channel. One that is not was in a
  // shadow, or under a thread, and is left out rather than bending the curve the wrong way.
  const ladder: { k: number; relative: Rgb }[] = [{ k: 0, relative: [1, 1, 1] }]
  for (const patch of greys) {
    const last = ladder[ladder.length - 1].relative
    if (patch.relative.every((v, c) => v < last[c] - 0.004)) ladder.push(patch)
    else if (patch.k === 1) return { ok: false, reason: 'The grey patches could not be read in order. Check nothing lies across them.' }
  }
  if (ladder.length < 5) return { ok: false, reason: 'Too few of the grey patches could be read. Check nothing lies across them.' }

  // Where each step is sent: its own brightness, rescaled so the black patch lands on the same
  // target as the two-dot correction's black dot, and the paper on its white.
  const whiteTarget = srgbToLinear(WHITE_TARGET)
  const blackTarget = srgbToLinear(BLACK_TARGET)
  const blackBrightness = brightness(ladder[ladder.length - 1].relative)
  const targets = ladder.map(
    (step) => blackTarget + ((brightness(step.relative) - blackBrightness) / (1 - blackBrightness)) * (whiteTarget - blackTarget),
  )

  const curve = (c: number): Uint8Array => {
    // Darkest first, so the knots run left to right.
    const xs = ladder.map((step) => step.relative[c]).reverse()
    const ys = [...targets].reverse()
    return Uint8Array.from({ length: CURVE_STEPS + 1 }, (_, i) => linearToSrgb(interpolate(xs, ys, (i / CURVE_STEPS) * CURVE_MAX)))
  }

  return { ok: true, shading: { pageFromPhoto, planes: planes as Shading['planes'], curves: [curve(0), curve(1), curve(2)] } }
}

export function planeAt(plane: Plane, at: Point): number {
  return plane[0] + plane[1] * at.x + plane[2] * at.y
}

/** Least-squares plane per channel through the readings: three normal equations, solved by Cramer's rule. */
function fitPlanes(samples: readonly { at: Point; value: Rgb }[]): [Plane, Plane, Plane] | null {
  let n = 0
  let sx = 0
  let sy = 0
  let sxx = 0
  let sxy = 0
  let syy = 0
  for (const { at } of samples) {
    n++
    sx += at.x
    sy += at.y
    sxx += at.x * at.x
    sxy += at.x * at.y
    syy += at.y * at.y
  }
  const det = n * (sxx * syy - sxy * sxy) - sx * (sx * syy - sxy * sy) + sy * (sx * sxy - sxx * sy)
  if (Math.abs(det) < 1e-9) return null
  const plane = (c: number): Plane => {
    let sv = 0
    let sxv = 0
    let syv = 0
    for (const { at, value } of samples) {
      sv += value[c]
      sxv += at.x * value[c]
      syv += at.y * value[c]
    }
    const a = (sv * (sxx * syy - sxy * sxy) - sx * (sxv * syy - sxy * syv) + sy * (sxv * sxy - sxx * syv)) / det
    const b = (n * (sxv * syy - sxy * syv) - sv * (sx * syy - sxy * sy) + sy * (sx * syv - sxv * sy)) / det
    const d = (n * (sxx * syv - sxv * sxy) - sx * (sx * syv - sxv * sy) + sv * (sx * sxy - sxx * sy)) / det
    return [a, b, d]
  }
  return [plane(0), plane(1), plane(2)]
}

/** Straight lines between the knots, and the end segments carried on past them. */
function interpolate(xs: readonly number[], ys: readonly number[], x: number): number {
  const last = xs.length - 1
  let i = 0
  if (x <= xs[0]) i = 0
  else if (x >= xs[last]) i = last - 1
  else while (i < last - 1 && x > xs[i + 1]) i++
  const slope = (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i])
  return ys[i] + (x - xs[i]) * slope
}
