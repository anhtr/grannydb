import type { Homography } from './homography'
import { SRGB_TO_LINEAR } from './levels'

/**
 * The photo page's colour correction as the warp applies it, pixel by pixel. How it is worked out
 * from a photo is in `pageShading.ts`; this is apart so the warp can use it without depending on
 * everything that measures it.
 */

/** How the colour at a point of the photo is corrected. Built by `pageShading`, applied by `warpToSquare`. */
export interface Shading {
  /** Photo pixels to page inches, so each pixel knows where on the page it is. */
  pageFromPhoto: Homography
  /** Per channel, the paper's brightness (linear) at page (x, y) is `p[0] + p[1]·x + p[2]·y`. */
  planes: readonly [Plane, Plane, Plane]
  /** Per channel: a value divided by its plane, as an index scaled by `CURVE_STEPS / CURVE_MAX`, to the byte to store. */
  curves: readonly [Uint8Array, Uint8Array, Uint8Array]
}

export type Plane = readonly [number, number, number]

/** The curves cover up to a quarter brighter than the paper: a white yarn under the lamp can be. */
export const CURVE_MAX = 1.25
export const CURVE_STEPS = 2048

/** The byte to store for byte `value` of channel `c` of a pixel at page position (`px`, `py`). */
export function shade(shading: Shading, c: number, value: number, px: number, py: number): number {
  const plane = shading.planes[c]
  const relative = SRGB_TO_LINEAR[value] / (plane[0] + plane[1] * px + plane[2] * py)
  const index = Math.round((relative / CURVE_MAX) * CURVE_STEPS)
  return shading.curves[c][index < 0 ? 0 : index > CURVE_STEPS ? CURVE_STEPS : index]
}
