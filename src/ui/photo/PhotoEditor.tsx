import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  clampPoint,
  CORNER_NAMES,
  defaultQuad,
  levels,
  quadProblem,
  quadSide,
  readPhotoPage,
  sampleDisc,
  sampleRadius,
} from '../../core/image'
import type { PhotoPageReading, Point, Quad } from '../../core/image'
import { Button } from '../components'
import { useDialog } from '../dialog'
import { WORKING_MAX_EDGE } from './decode'
import { paintLoupe, paintPicture, paintSquare, readPixels, straighten } from './pixels'

/** The things that can be dragged: the four corners in `Quad` order, then the two colour markers. */
const HANDLES = [
  ...CORNER_NAMES.map((name) => ({ name: `${name} corner`, kind: 'corner' as const })),
  { name: 'White dot', kind: 'white' as const },
  { name: 'Black dot', kind: 'black' as const },
]
const WHITE = 4
const BLACK = 5

const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}

/** The printable page the corners and colours can be read from. Served beside the app, from `public/`. */
const PHOTO_PAGE_URL = `${import.meta.env.BASE_URL}photo-page.pdf`

/** Canvas pixels, not CSS ones: twice what is shown, so both stay sharp on a phone's screen. */
const LOUPE_PIXELS = 224
const PREVIEW_PIXELS = 192

/** The corners start as a centred square; the colour markers start out of its way, in the top corners. */
function startingPoints(width: number, height: number): Point[] {
  const inset = Math.min(width, height) * 0.08
  return [...defaultQuad(width, height), { x: inset, y: inset }, { x: width - inset, y: inset }]
}

export interface PhotoEditorProps {
  /** The picture as decoded: upright, and no larger than `WORKING_MAX_EDGE`. */
  source: HTMLCanvasElement
  /** What is being made, lower case, for the button: "photo". */
  label: string
  correctColours: boolean
  onCorrectColours: (on: boolean) => void
  /** The result is being encoded and stored; nothing can be pressed meanwhile. */
  busy?: boolean
  /** Why the last result could not be kept. Shown here because the page behind is covered. */
  error?: string | null
  /** Handed the straightened, colour-corrected square, at the resolution it was photographed. */
  onUse: (result: HTMLCanvasElement) => void
  onCancel: () => void
}

/**
 * The step every photo goes through: say where the four corners of the square are, and get back
 * the square as if it had been photographed from straight above.
 *
 * **All positions are in the picture's own pixels**, never the screen's. The picture is drawn at
 * whatever size the dialog allows, and the corners are placed over it as percentages, so nothing
 * here needs to know that size except the one function that turns a pointer position back into a
 * picture position (`toPicture`). The numbers handed to the warp are then the numbers on screen,
 * with no second coordinate system to drift out of step when the window is resized or the phone
 * turned.
 *
 * Each handle is a real `<button>`. That is what makes it reachable by Tab and nameable by a
 * screen reader for nothing, and the arrow keys then move it - a drag is the only way in for a
 * finger, but it cannot be the only way in.
 *
 * Rendered through a portal to `<body>`. The control that opens it sits inside the record's
 * `<form>`, and a dialog left inside that form would submit it when Enter is pressed on the
 * checkbox below.
 */
export function PhotoEditor({
  source,
  label,
  correctColours,
  onCorrectColours,
  busy = false,
  error = null,
  onUse,
  onCancel,
}: PhotoEditorProps) {
  const { width, height } = source
  const titleId = useId()
  const hintId = useId()
  const statusId = useId()
  const correctId = useId()
  // Onto the dialog, not its first control: that would be a corner, and a corner that has focus
  // shows the loupe over a picture nobody has looked at yet.
  const dialog = useDialog<HTMLDivElement>(onCancel, { modal: true, focus: 'container' })
  const stage = useRef<HTMLDivElement>(null)
  const picture = useRef<HTMLCanvasElement>(null)
  const loupe = useRef<HTMLCanvasElement>(null)
  const preview = useRef<HTMLCanvasElement>(null)
  /** The handle under a pointer, and how far from its centre the pointer took hold of it. */
  const drag = useRef<{ index: number; dx: number; dy: number } | null>(null)

  const [points, setPoints] = useState(() => startingPoints(width, height))
  /** The handle the loupe is showing: the one being dragged, or being moved with the keys. */
  const [magnified, setMagnified] = useState<number | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  /** What the photo page said, once it has been looked for; null while looking. */
  const [reading, setReading] = useState<PhotoPageReading | null>(null)
  /** With the page found, whether to use its colour correction. On unless unticked for this photo. */
  const [pageColours, setPageColours] = useState(true)
  /** Set once a corner is moved by hand, so a page found afterwards does not move it back. */
  const touched = useRef(false)

  // Read once. It is the whole picture as numbers - some megabytes - and every preview, sample and
  // final warp below is arithmetic on this one copy.
  const pixels = useMemo(() => readPixels(source), [source])
  const quad = useMemo(() => points.slice(0, 4) as unknown as Quad, [points])
  const problem = quadProblem(quad)

  // With a photo page in the picture its paper and grey row correct the colours, and the two dot
  // markers are not needed. Without one, the editor is as it was before there was a page.
  const onPage = reading !== null && reading.pageProblem === null
  const correcting = onPage ? pageColours : correctColours
  const radius = sampleRadius(width, height)
  const white = points[WHITE]
  const black = points[BLACK]
  const correction = useMemo(
    () =>
      correctColours && !onPage ? levels(sampleDisc(pixels, black, radius), sampleDisc(pixels, white, radius)) : null,
    [correctColours, onPage, pixels, black, white, radius],
  )
  const luts = correction?.ok ? correction.luts : undefined
  const shading = onPage && pageColours && reading.shading?.ok ? reading.shading.shading : undefined
  const pageRefusal = onPage && pageColours && reading.shading && !reading.shading.ok ? reading.shading.reason : null
  const refusal = problem ?? pageRefusal ?? (correction && !correction.ok ? correction.reason : null)

  // How much of the picture the loupe shows, and how far one press of an arrow key goes: both a
  // fraction of the picture, so they feel the same on a small upload as on a camera original.
  const longest = Math.max(width, height)
  const span = Math.max(16, longest / 10)
  const nudge = Math.max(1, longest / 500)

  useEffect(() => {
    if (picture.current) paintPicture(picture.current, source)
  }, [source])

  // Look for the photo page once the dialog has been drawn: it takes a moment on a large photo, and
  // the picture is worth seeing in the meantime. Its corners are only a starting place - they go
  // where the handles are, and can be dragged like any others.
  useEffect(() => {
    const timer = setTimeout(() => {
      const found = readPhotoPage(pixels)
      setReading(found)
      if (found.quad && !touched.current) {
        const quad = found.quad.map((p) => clampPoint(p, width, height))
        setPoints((was) => [...quad, ...was.slice(4)])
      }
    }, 0)
    return () => clearTimeout(timer)
  }, [pixels, width, height])

  // The result as it will be stored, redrawn on every move. It is small, so the same warp that
  // takes a noticeable moment at full size is instant here - and it is the only honest way to show
  // what "Correct colours" is about to do.
  useEffect(() => {
    if (preview.current && !problem) paintSquare(preview.current, pixels, quad, luts, shading)
  }, [pixels, quad, luts, shading, problem])

  useEffect(() => {
    if (loupe.current && magnified !== null) paintLoupe(loupe.current, source, points[magnified], span)
  }, [source, points, magnified, span])

  const toPicture = (e: { clientX: number; clientY: number }): Point | null => {
    const rect = stage.current?.getBoundingClientRect()
    if (!rect || rect.width === 0 || rect.height === 0) return null
    return { x: ((e.clientX - rect.left) / rect.width) * width, y: ((e.clientY - rect.top) / rect.height) * height }
  }

  const move = (index: number, to: Point) => {
    touched.current = true
    const next = clampPoint(to, width, height)
    setPoints((was) => was.map((point, i) => (i === index ? next : point)))
  }

  const onPointerDown = (index: number) => (e: PointerEvent<HTMLButtonElement>) => {
    const at = toPicture(e)
    if (!at || e.button !== 0) return
    // Captured, so the handle keeps hearing about a pointer that has left it - which a dragged
    // finger does at once. It can refuse (the pointer is already gone, or there is no such method
    // where the tests run), and then the drag simply lasts for as long as the pointer stays on.
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // Nothing to do: see above.
    }
    // The handle is held where it was taken hold of. Without the offset it would jump to put its
    // centre under the finger, moving a corner that was only touched.
    drag.current = { index, dx: points[index].x - at.x, dy: points[index].y - at.y }
    setMagnified(index)
  }

  const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const held = drag.current
    const at = held ? toPicture(e) : null
    if (held && at) move(held.index, { x: at.x + held.dx, y: at.y + held.dy })
  }

  const endDrag = () => {
    if (!drag.current) return
    drag.current = null
    setMagnified(null)
  }

  const onKeyDown = (index: number) => (e: KeyboardEvent<HTMLButtonElement>) => {
    const direction = ARROWS[e.key]
    if (!direction) return
    // Or the arrows would also scroll the dialog under the picture.
    e.preventDefault()
    const step = nudge * (e.shiftKey ? 10 : 1)
    move(index, { x: points[index].x + direction[0] * step, y: points[index].y + direction[1] * step })
    setMagnified(index)
  }

  const use = () => {
    if (refusal !== null) return
    setFailure(null)
    try {
      // As many pixels as the longest edge had in the photo - see `quadSide` - and the encoder
      // scales down from there. Scaling down afterwards averages; warping straight to the final
      // size would sample one point in several and shimmer on the stitches.
      onUse(straighten(pixels, quad, Math.min(quadSide(quad), WORKING_MAX_EDGE), luts, shading))
    } catch (e) {
      setFailure(e instanceof Error ? e.message : String(e))
    }
  }

  const outline = quad.map((p) => `${p.x},${p.y}`).join(' ')
  const shown = magnified === null ? null : points[magnified]
  const message = failure ?? error

  return createPortal(
    // No click-outside-to-close, unlike the other dialogs: a drag that ends past the edge of the
    // picture ends on the backdrop, and would throw away the corners it had just placed.
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 px-2 py-[2dvh]">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="w-full max-w-2xl space-y-3 rounded-2xl border border-line bg-paper p-3 shadow-lg outline-none"
      >
        <div className="space-y-1 px-1">
          <h2 id={titleId} className="font-medium">
            Mark the four corners
          </h2>
          <p id={hintId} className="text-sm text-muted">
            Drag each marker onto a corner of the square. With a keyboard, the arrow keys move a marker and Shift
            moves it further.
          </p>
          <p aria-live="polite" className="text-sm">
            {reading === null
              ? 'Looking for the photo page…'
              : !onPage
                ? null
                : reading.squareFound
                  ? 'Found the photo page and the square. Check the corners before you use the photo.'
                  : 'Found the photo page, but not the square on it. Drag the corners onto the square.'}
          </p>
        </div>

        <div
          ref={stage}
          className="relative mx-auto w-full select-none"
          // The width is capped rather than the height: an element told both its width and a
          // smaller height keeps the width and loses its shape, and every position below is a
          // percentage of this box.
          style={{ aspectRatio: `${width} / ${height}`, maxWidth: `calc(58dvh * ${width / height})` }}
        >
          <canvas ref={picture} className="block size-full rounded-lg" />
          <svg
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 size-full"
          >
            {/* Everything that will be thrown away, dimmed: the picture's rectangle with the shape cut out of it. */}
            <path d={`M0 0H${width}V${height}H0Z M${outline}Z`} fillRule="evenodd" fill="black" fillOpacity={0.45} />
            {/* Dark under light, so the line shows against pale yarn and dark yarn alike. */}
            <polygon points={outline} fill="none" stroke="black" strokeOpacity={0.7} strokeWidth={4} vectorEffect="non-scaling-stroke" />
            <polygon
              points={outline}
              fill="none"
              stroke={problem ? '#f87171' : 'white'}
              strokeWidth={2}
              strokeDasharray={problem ? '6 4' : undefined}
              vectorEffect="non-scaling-stroke"
            />
          </svg>

          {HANDLES.map((handle, index) => {
            if (handle.kind !== 'corner' && (!correctColours || onPage)) return null
            const at = points[index]
            return (
              <button
                key={handle.name}
                type="button"
                aria-label={handle.name}
                aria-describedby={hintId}
                disabled={busy}
                // 44 pixels to take hold of, around a ring small enough to see the corner through.
                // `touch-none` is what lets a finger drag it: without it the browser takes the
                // gesture for a scroll and cancels the pointer.
                className="group absolute flex size-11 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none items-center justify-center rounded-full outline-none"
                style={{ left: `${(at.x / width) * 100}%`, top: `${(at.y / height) * 100}%` }}
                onPointerDown={onPointerDown(index)}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onLostPointerCapture={endDrag}
                onKeyDown={onKeyDown(index)}
                // Tab arriving, as opposed to a click: the key comes up on the handle it landed on.
                onKeyUp={() => setMagnified(index)}
                onBlur={() => {
                  if (!drag.current) setMagnified(null)
                }}
              >
                <span
                  className={`size-5 rounded-full border-2 ring-1 group-focus-visible:ring-4 group-focus-visible:ring-accent ${
                    handle.kind === 'black' ? 'border-black ring-white' : 'border-white ring-black/70'
                  }`}
                />
                {handle.kind !== 'corner' ? (
                  <span className="absolute left-1/2 top-full -mt-2.5 -translate-x-1/2 rounded bg-black/70 px-1 text-[10px] font-medium leading-4 text-white">
                    {handle.kind === 'white' ? 'White' : 'Black'}
                  </span>
                ) : null}
              </button>
            )
          })}

          {magnified !== null && shown ? (
            // What is under the finger, which the finger is hiding. On the far side of the picture
            // from the handle, so it is never itself under the finger.
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute top-2 size-28 overflow-hidden rounded-full border-2 border-white shadow-lg ring-1 ring-black/70 ${
                shown.x < width / 2 ? 'right-2' : 'left-2'
              }`}
            >
              <canvas ref={loupe} width={LOUPE_PIXELS} height={LOUPE_PIXELS} className="block size-full" />
              <span className="absolute left-1/2 top-0 h-full w-px -translate-x-1/2 bg-white mix-blend-difference" />
              <span className="absolute left-0 top-1/2 h-px w-full -translate-y-1/2 bg-white mix-blend-difference" />
              {HANDLES[magnified].kind !== 'corner' ? (
                // The patch a colour marker reads, to scale: all of it has to be on the dot.
                <span
                  className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white mix-blend-difference"
                  style={{ width: `${((radius * 2 + 1) / span) * 100}%`, height: `${((radius * 2 + 1) / span) * 100}%` }}
                />
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="flex items-start gap-3 px-1">
          <canvas
            ref={preview}
            width={PREVIEW_PIXELS}
            height={PREVIEW_PIXELS}
            role="img"
            aria-label={`The ${label} as it will be stored`}
            className={`size-24 shrink-0 rounded-xl border border-line ${problem ? 'opacity-40' : ''}`}
          />
          <div className="min-w-0 flex-1 space-y-1">
            <label htmlFor={correctId} className="tap-target flex items-center gap-3">
              <input
                id={correctId}
                type="checkbox"
                className="size-5 accent-[var(--color-accent)]"
                checked={correcting}
                disabled={busy}
                onChange={(e) => (onPage ? setPageColours(e.target.checked) : onCorrectColours(e.target.checked))}
              />
              <span className="text-sm font-medium">Correct colours</span>
            </label>
            <p className="text-xs text-muted">
              {onPage ? (
                'Balanced from the paper and the grey patches of the photo page.'
              ) : (
                <>
                  {correctColours
                    ? 'Put the White and Black markers on the white dot and the black dot of the card. '
                    : 'For a square photographed on the photo page, or on a card with a white dot and a black dot. '}
                  <a href={PHOTO_PAGE_URL} target="_blank" rel="noopener" className="underline">
                    Print the photo page
                  </a>
                </>
              )}
            </p>
          </div>
        </div>

        {/* Always there, and announced when it changes: the button it explains cannot take focus while disabled. */}
        <p id={statusId} role="status" className="min-h-5 px-1 text-sm text-red-600 dark:text-red-400">
          {refusal ?? ''}
        </p>
        {message ? (
          <p role="alert" className="px-1 text-sm text-red-600 dark:text-red-400">
            {message}
          </p>
        ) : null}

        <div className="flex justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy || refusal !== null} aria-describedby={statusId} onClick={use}>
            {busy ? 'Preparing…' : `Use ${label}`}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
