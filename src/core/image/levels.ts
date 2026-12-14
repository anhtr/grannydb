import type { Point } from './quad'

/**
 * Colour correction from two reference dots in the photo: one known to be white, one known to be
 * black.
 *
 * A camera does not record the colour of a thing. It records the light that came off it, which is
 * the thing's colour multiplied by whatever was lighting it - warm bulbs, a grey window, the
 * phone's own guess at exposure. The same square photographed twice comes out two colours. A dot
 * of known colour in the frame is how to divide the lighting back out: whatever the white dot came
 * out as *is* the lighting, channel by channel.
 *
 * With two dots there are two knowns per channel, which is exactly enough for a straight line:
 *
 *     out = blackTarget + (in - black) × (whiteTarget - blackTarget) / (white - black)
 *
 * The white dot fixes the scale of each channel (white balance and exposure); the black dot fixes
 * its offset (haze, glare, a lifted black). This is the "levels" adjustment of any photo editor,
 * with the eyedroppers placed for you. It is not a colour profile: a line per channel cannot fix a
 * camera that confuses one colour for another, only one that sees every colour through a tint.
 *
 * **All of it happens in linear light.** The numbers in an image file are not proportional to
 * light; they are gamma-encoded, roughly a square root, so that the steps are spent where eyes can
 * see them. Lighting multiplies *light*, so the line above is only true of linear values: decode,
 * correct, encode. Doing it on the file's numbers directly would shift mid-tones the wrong way.
 */

export type Rgb = readonly [number, number, number]

/** A lookup table per channel, from the byte in the photo to the byte to store. */
export type ChannelLuts = readonly [Uint8Array, Uint8Array, Uint8Array]

export interface Pixels {
  /** RGBA, row by row, as `ImageData.data`. */
  data: Uint8ClampedArray
  width: number
  height: number
}

/**
 * What the dots are mapped to, as stored bytes. Not 255 and 0: paper is not a perfect reflector
 * and ink is not a hole, and aiming at the extremes would leave no room above the paper for a
 * yarn that is brighter than it. The exact numbers matter less than their being the *same*
 * numbers for every photo, which is the point - squares photographed on different days can be
 * compared.
 */
export const WHITE_TARGET = 240
export const BLACK_TARGET = 32

/** A white dot this bright (as a byte) has clipped in at least one channel: its real level is unknown. */
const CLIPPED = 250

/** Least gap between the dots, in linear light, in every channel. Below it the line is mostly noise. */
const MIN_SPAN = 0.1

export function srgbToLinear(byte: number): number {
  const v = byte / 255
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}

export function linearToSrgb(linear: number): number {
  const v = Math.min(Math.max(linear, 0), 1)
  return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055))
}

/** Each possible byte, decoded to linear light. */
export const SRGB_TO_LINEAR = Float64Array.from({ length: 256 }, (_, byte) => srgbToLinear(byte))
const TO_LINEAR = SRGB_TO_LINEAR

/** Radius of the patch read under a marker: big enough to average out grain, small enough to stay on a dot. */
export function sampleRadius(width: number, height: number): number {
  return Math.max(3, Math.round(Math.max(width, height) / 160))
}

/**
 * The mean colour of a disc of the picture, in linear light.
 *
 * A mean, not one pixel: a single pixel of a phone photo is mostly sensor noise and JPEG blocks.
 * And the mean is taken of the linear values, for the same reason as everything else here - the
 * average of two amounts of light is the average of the light, not of its encoding.
 */
export function sampleDisc(pixels: Pixels, centre: Point, radius: number): Rgb {
  const { data, width, height } = pixels
  const cx = Math.min(Math.max(Math.round(centre.x - 0.5), 0), width - 1)
  const cy = Math.min(Math.max(Math.round(centre.y - 0.5), 0), height - 1)
  const sum = [0, 0, 0]
  let count = 0
  for (let y = Math.max(cy - radius, 0); y <= Math.min(cy + radius, height - 1); y++) {
    for (let x = Math.max(cx - radius, 0); x <= Math.min(cx + radius, width - 1); x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 > radius ** 2) continue
      const at = (y * width + x) * 4
      sum[0] += TO_LINEAR[data[at]]
      sum[1] += TO_LINEAR[data[at + 1]]
      sum[2] += TO_LINEAR[data[at + 2]]
      count++
    }
  }
  return [sum[0] / count, sum[1] / count, sum[2] / count]
}

export type LevelsResult = { ok: true; luts: ChannelLuts } | { ok: false; reason: string }

/**
 * The correction for a photo whose white dot measured `white` and black dot `black` (linear light,
 * as `sampleDisc` returns), or the reason there is none.
 *
 * Refusing is part of the job. A correction is a division by `white - black`, and when the markers
 * are on the wrong thing that number is small or meaningless and the result is a confidently
 * wrong picture - worse than an uncorrected one, because it looks deliberate.
 */
export function levels(black: Rgb, white: Rgb): LevelsResult {
  if (white.some((v) => linearToSrgb(v) >= CLIPPED)) {
    return {
      ok: false,
      reason: 'The white dot is too bright in this photo to measure. Retake it with less light or glare on the card.',
    }
  }
  if (white.some((v, channel) => v - black[channel] < MIN_SPAN)) {
    return {
      ok: false,
      reason: 'The white and black markers read as nearly the same colour. Put each one on its dot.',
    }
  }

  const whiteTarget = srgbToLinear(WHITE_TARGET)
  const blackTarget = srgbToLinear(BLACK_TARGET)
  const lut = (channel: number): Uint8Array => {
    const gain = (whiteTarget - blackTarget) / (white[channel] - black[channel])
    return Uint8Array.from({ length: 256 }, (_, byte) =>
      linearToSrgb(blackTarget + (TO_LINEAR[byte] - black[channel]) * gain),
    )
  }
  return { ok: true, luts: [lut(0), lut(1), lut(2)] }
}
