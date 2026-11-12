import type { ReactNode } from 'react'
import { usePhoto } from '../../app/usePhoto'
import { useOnScreen } from '../useOnScreen'

/**
 * A record's photo where it has one and it can be shown, and `fallback` everywhere else.
 *
 * The fallback is what the row showed before photos existed - for a square, its colour glyph - and
 * it is shown while the photo loads, when there is none, without a token, offline with nothing
 * held, and when a download fails. So a list is never worse than it was without photos, and never
 * waits: every row draws its glyph at once and swaps in its photo when the bytes arrive.
 *
 * Nothing is read or fetched until the row is near the screen (`useOnScreen`).
 */
export function PhotoOrGlyph({
  path,
  alt,
  size,
  fallback,
  className = '',
}: {
  path: string
  alt: string
  /** Width and height in CSS pixels, the same as the fallback's, so the row does not move. */
  size: number
  fallback: ReactNode
  className?: string
}) {
  const [ref, onScreen] = useOnScreen<HTMLSpanElement>()
  const photo = usePhoto(path, onScreen)
  return (
    <span ref={ref} className={`inline-flex shrink-0 ${className}`} style={{ width: size, height: size }}>
      {photo.url ? (
        <img
          src={photo.url}
          alt={alt}
          width={size}
          height={size}
          className="rounded-md border border-black/15 object-cover"
        />
      ) : (
        fallback
      )}
    </span>
  )
}
