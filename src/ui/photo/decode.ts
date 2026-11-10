/**
 * Turning a picked file into pixels.
 *
 * Everything a photo goes through before it is stored starts here, and the step is not optional
 * even for a picture that is already a small square JPEG: drawing it to a canvas and encoding that
 * is what **strips the metadata**. A phone photo carries where it was taken; the repo is public and
 * Git never forgets a blob. Only pixels leave this function.
 */

/**
 * Longest edge of the working copy. A 12-megapixel original is far more than a 1024-pixel result
 * can use, and iOS refuses canvases much past 16 million pixels - quietly, by drawing nothing.
 */
export const WORKING_MAX_EDGE = 2048

export class UnreadableImageError extends Error {
  constructor() {
    super('That file could not be read as a picture.')
    this.name = 'UnreadableImageError'
  }
}

/**
 * Through an `<img>` rather than `createImageBitmap`: every current browser turns an `<img>` the
 * way its EXIF orientation says before drawing it, while the option that asks `createImageBitmap`
 * to do the same arrived later and is ignored by the browsers without it - which gives a photo
 * lying on its side and no error to notice.
 */
function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      URL.revokeObjectURL(url)
      resolve(image)
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new UnreadableImageError())
    }
    image.src = url
  })
}

export function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext('2d')
  if (!context) throw new Error('This browser could not open a canvas to prepare the photo.')
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'
  return context
}

/** The picture upright, scaled down to at most `WORKING_MAX_EDGE` on its longer side. */
export async function decodeImage(file: Blob): Promise<HTMLCanvasElement> {
  const image = await loadImage(file)
  const { naturalWidth: width, naturalHeight: height } = image
  if (width === 0 || height === 0) throw new UnreadableImageError()
  const scale = Math.min(1, WORKING_MAX_EDGE / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const context = context2d(canvas)
  // JPEG has no transparency, and a canvas's "nothing" encodes as black. White is what a cut-out
  // PNG was drawn against wherever it was last looked at.
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas
}

/** The largest square from the middle of the picture. */
export function centreSquare(source: HTMLCanvasElement): HTMLCanvasElement {
  const side = Math.min(source.width, source.height)
  const canvas = document.createElement('canvas')
  canvas.width = side
  canvas.height = side
  context2d(canvas).drawImage(
    source,
    Math.floor((source.width - side) / 2),
    Math.floor((source.height - side) / 2),
    side,
    side,
    0,
    0,
    side,
    side,
  )
  return canvas
}
