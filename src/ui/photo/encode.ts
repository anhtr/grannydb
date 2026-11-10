import { encodeWithinBudget, IMAGE_TARGET_BYTES } from '../../core/image'
import { context2d } from './decode'

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('This browser could not encode the photo.'))),
      'image/jpeg',
      quality,
    )
  })
}

/**
 * A square canvas as JPEG bytes within the size budget. The search for a size and quality that fit
 * is `encodeWithinBudget` in `core/image`; this supplies the one thing it cannot do in Node, which
 * is the encoding itself.
 */
export async function encodeSquare(source: HTMLCanvasElement, targetBytes = IMAGE_TARGET_BYTES): Promise<Uint8Array> {
  // The search asks for the same size at several qualities; scale once per size, not once per try.
  const scaled = new Map<number, HTMLCanvasElement>()
  const atSize = (size: number): HTMLCanvasElement => {
    if (size === source.width) return source
    let canvas = scaled.get(size)
    if (!canvas) {
      canvas = document.createElement('canvas')
      canvas.width = size
      canvas.height = size
      context2d(canvas).drawImage(source, 0, 0, size, size)
      scaled.set(size, canvas)
    }
    return canvas
  }

  const best = await encodeWithinBudget(
    async (size, quality) => {
      const blob = await toJpeg(atSize(size), quality)
      return { bytes: blob.size, result: blob }
    },
    targetBytes,
    source.width,
  )
  return new Uint8Array(await best.result.arrayBuffer())
}
