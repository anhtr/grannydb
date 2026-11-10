/**
 * Choosing a size and a JPEG quality that land under a byte budget.
 *
 * A JPEG encoder takes a quality and gives back whatever size that produces; there is no "make it
 * 100 KB". So the size is found by **searching**: encode, measure, adjust. Two dials exist - the
 * pixel dimensions and the quality - and they do not trade evenly. A big picture squeezed to a low
 * quality is blocky; a small one at a high quality is merely small. The policy here is to prefer
 * pixels, but never at a quality below `MIN_QUALITY`: walk a ladder of sizes from the largest down,
 * and take the first that fits the budget at an acceptable quality, at the best quality that fits.
 *
 * This module is only the search. The encoder is passed in, which keeps it free of canvases - it
 * runs in Node, and the tests drive it with a formula instead of a JPEG library.
 */

/** Edge lengths tried, largest first. All squares; the last is the floor nothing goes below. */
export const SIZE_LADDER: readonly number[] = [1024, 896, 768, 640, 512, 384]

/** Above this JPEG spends bytes on detail nobody can see at these sizes. */
export const MAX_QUALITY = 0.92

/** Below this the blocks show in flat areas of yarn. A smaller picture looks better than that. */
export const MIN_QUALITY = 0.6

/** Bisection steps per size. Six narrows 0.60-0.92 to within half a percent of quality. */
const SEARCH_STEPS = 6

export interface Encoded<T> {
  size: number
  quality: number
  bytes: number
  /** Whatever the encoder produced - a Blob in the browser. */
  result: T
}

/** Encode at `size` pixels square and `quality` (0 to 1); report the bytes and hand back the result. */
export type Encoder<T> = (size: number, quality: number) => Promise<{ bytes: number; result: T }>

/**
 * The largest, then best, encoding within `targetBytes`.
 *
 * `maxSize` is the source's own edge length: sizes above it are skipped, since enlarging a picture
 * adds bytes and no detail, and it is offered as a rung itself so a small source is not shrunk to
 * the next ladder step for no reason.
 *
 * If nothing fits even at the smallest size and lowest quality - which for a photo of wool would
 * take something pathological - that smallest, lowest encoding is returned anyway and the caller
 * can see from `bytes` that it is over. Refusing to save a photo at all would be the worse failure.
 */
export async function encodeWithinBudget<T>(
  encode: Encoder<T>,
  targetBytes: number,
  maxSize: number,
  ladder: readonly number[] = SIZE_LADDER,
): Promise<Encoded<T>> {
  const cap = Math.max(Math.floor(maxSize), 1)
  const sizes = [...new Set([Math.min(cap, ladder[0]), ...ladder.filter((s) => s <= cap)])]

  let fallback: Encoded<T> | null = null
  for (const size of sizes) {
    const top = await encode(size, MAX_QUALITY)
    if (top.bytes <= targetBytes) return { size, quality: MAX_QUALITY, ...top }

    const bottom = await encode(size, MIN_QUALITY)
    fallback = { size, quality: MIN_QUALITY, ...bottom }
    if (bottom.bytes > targetBytes) continue

    // Fits at the bottom and not at the top: bisect for the highest quality that still fits.
    let best: Encoded<T> = fallback
    let low = MIN_QUALITY
    let high = MAX_QUALITY
    for (let step = 0; step < SEARCH_STEPS; step++) {
      const quality = (low + high) / 2
      const attempt = await encode(size, quality)
      if (attempt.bytes <= targetBytes) {
        best = { size, quality, ...attempt }
        low = quality
      } else {
        high = quality
      }
    }
    return best
  }

  // `sizes` is never empty, so the loop ran and left its last (smallest) attempt here.
  return fallback!
}
