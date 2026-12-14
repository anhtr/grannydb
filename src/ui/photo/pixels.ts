import { warpToSquare } from '../../core/image'
import type { ChannelLuts, Pixels, Point, Quad, Shading } from '../../core/image'
import { context2d } from './decode'

/**
 * The canvas calls the photo editor makes, and nothing else.
 *
 * They are apart from the editor for the same reason `core/image` is apart from them. The
 * arithmetic (`core/image`) needs no browser, so it is tested in Node. The editor's behaviour -
 * which corner moves, what the keys do, when "Use photo" is refused - needs a DOM but no pixels, so
 * it is tested in jsdom with this module replaced. What is left here needs a real canvas, which
 * neither has, and is kept small enough to check by reading: each function is one or two canvas
 * calls around something already tested.
 */

/** Longest edge of the picture as drawn in the editor. A screen has no use for more. */
const DISPLAY_MAX_EDGE = 1024

/** The canvas's pixels as plain numbers, for `core/image`. */
export function readPixels(source: HTMLCanvasElement): Pixels {
  const { data, width, height } = context2d(source).getImageData(0, 0, source.width, source.height)
  return { data, width, height }
}

/** Draw the whole picture into the editor's canvas, scaled down to what a screen can show. */
export function paintPicture(canvas: HTMLCanvasElement, source: HTMLCanvasElement): void {
  const scale = Math.min(1, DISPLAY_MAX_EDGE / Math.max(source.width, source.height))
  canvas.width = Math.max(1, Math.round(source.width * scale))
  canvas.height = Math.max(1, Math.round(source.height * scale))
  context2d(canvas).drawImage(source, 0, 0, canvas.width, canvas.height)
}

/**
 * Draw the `span` × `span` pixels of the picture around `centre` to fill the loupe's canvas.
 *
 * The part to draw is cut to the picture by hand rather than handed to `drawImage` hanging off the
 * edge: what a browser does with a source rectangle partly outside the image has differed between
 * them, and a corner on the very edge of the photo is the ordinary case, not a rare one.
 */
export function paintLoupe(canvas: HTMLCanvasElement, source: HTMLCanvasElement, centre: Point, span: number): void {
  const context = context2d(canvas)
  context.fillStyle = '#000000'
  context.fillRect(0, 0, canvas.width, canvas.height)
  const left = centre.x - span / 2
  const top = centre.y - span / 2
  const sx = Math.max(left, 0)
  const sy = Math.max(top, 0)
  const sw = Math.min(left + span, source.width) - sx
  const sh = Math.min(top + span, source.height) - sy
  if (sw <= 0 || sh <= 0) return
  const zoom = canvas.width / span
  context.drawImage(source, sx, sy, sw, sh, (sx - left) * zoom, (sy - top) * zoom, sw * zoom, sh * zoom)
}

/** Fill a square canvas with the part of the picture inside `quad`, straightened. */
export function paintSquare(
  canvas: HTMLCanvasElement,
  pixels: Pixels,
  quad: Quad,
  luts?: ChannelLuts,
  shading?: Shading,
): void {
  const size = canvas.width
  context2d(canvas).putImageData(new ImageData(warpToSquare(pixels, quad, size, luts, shading), size, size), 0, 0)
}

/** The same, as a new canvas `size` pixels square: what goes on to be encoded and stored. */
export function straighten(
  pixels: Pixels,
  quad: Quad,
  size: number,
  luts?: ChannelLuts,
  shading?: Shading,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  paintSquare(canvas, pixels, quad, luts, shading)
  return canvas
}
