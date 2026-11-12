import { useRef, useState } from 'react'
import type { RefObject } from 'react'
import { imagePath, newImageToken } from '../../core/image'
import { appStore, putPhoto } from '../../core/store'
import { useAppState } from '../../app/hooks'
import { usePhoto } from '../../app/usePhoto'
import type { PhotoState } from '../../app/usePhoto'
import { Button } from '../components'
import type { FieldDisplayProps, FieldInputProps } from '../fields'
import { decodeImage } from './decode'
import { encodeSquare } from './encode'
import { PhotoEditor } from './PhotoEditor'

/** What a photo is of, for its `alt`: "Photo of square S012". */
function altText({ field, row, schema }: Pick<FieldDisplayProps, 'field' | 'row' | 'schema'>): string {
  const id = schema && row ? (row[schema.idField] ?? '') : ''
  const noun = schema ? `${schema.labelSingular.toLowerCase()} ${id}`.trim() : ''
  return noun ? `${field.label} of ${noun}` : field.label
}

function Thumbnail({ url, alt, size }: { url: string; alt: string; size: string }) {
  return <img src={url} alt={alt} className={`${size} shrink-0 rounded-xl border border-line object-cover`} />
}

/**
 * Whether this is a device to offer the camera on. `capture` on a file input means "open the
 * camera" on a phone and means nothing on a desktop browser, where the same button would open the
 * same file chooser as the one beside it. A coarse pointer - a finger - is the nearest thing a
 * page can ask to "is this a phone or a tablet". Guessing wrong costs one redundant button.
 */
function hasTouch(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(any-pointer: coarse)').matches
}

/**
 * The control for an `image` field: take or choose a picture, mark the square's corners on it, and
 * the form's value becomes the repo path the result will be committed at.
 *
 * A picked file goes through three steps, and there is no way round any of them (no "use it as it
 * is"): `decodeImage` turns it into pixels, `PhotoEditor` straightens the square out of them, and
 * `encodeSquare` fits that into the size budget. So every stored photo is square, small and
 * without metadata, whatever it started as.
 *
 * The camera is a file input with `capture`, not a viewfinder drawn by the page: the phone's own
 * camera app takes the picture and hands back a file, and from there it is the same path as an
 * upload. See ADR 0050.
 *
 * The order inside `onUse` is the part that matters. The bytes go into the device's photo store
 * **first** and only then does the form hear about the path, so there is no moment at which a path
 * exists whose bytes do not. The other order would leave a window - small, but real on a phone that
 * suspends tabs - in which a saved record points at a photo that was never kept, and that blocks
 * the next sync (`MissingPhotoError`). The cost of this order is the opposite leftover: bytes for a
 * form that is then cancelled. Those are harmless and are swept at the next start-up.
 *
 * Every photo makes a new path, including a replacement - see `core/image/paths.ts`.
 */
export function PhotoInput({ field, value, onChange, id, row, schema }: FieldInputProps) {
  const camera = useRef<HTMLInputElement>(null)
  const library = useRef<HTMLInputElement>(null)
  const [touch] = useState(hasTouch)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The store had to fall back to memory, so this photo will not outlive the tab.
  const [unkept, setUnkept] = useState(false)
  /** The picked picture, decoded, for as long as the editor is open on it. */
  const [editing, setEditing] = useState<HTMLCanvasElement | null>(null)
  const photo = usePhoto(value)
  const { prefs } = useAppState()

  const rowId = schema && row ? (row[schema.idField] ?? '') : ''
  if (!schema || rowId === '') {
    // An inline "+ New" form has no id until it is added, and the file is named after the id.
    return <p className="text-sm text-muted">Save this first, then add its photo from its own page.</p>
  }

  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await work()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const onPick = (picked: File) => run(async () => setEditing(await decodeImage(picked)))

  const onUse = (square: HTMLCanvasElement) =>
    run(async () => {
      const bytes = await encodeSquare(square)
      const path = imagePath(appStore.getState().config.dataDir, schema.table, rowId, newImageToken())
      setUnkept(!(await putPhoto(path, bytes)))
      onChange(path)
      setEditing(null)
    })

  const picker = (ref: RefObject<HTMLInputElement | null>, capture: boolean) => (
    <input
      ref={ref}
      type="file"
      accept="image/*"
      capture={capture ? 'environment' : undefined}
      className="hidden"
      // Not focusable and not announced: the button beside it is the control.
      tabIndex={-1}
      aria-hidden="true"
      onChange={(e) => {
        const picked = e.target.files?.[0]
        // Cleared so that picking the same file again is still a change.
        e.target.value = ''
        if (picked) void onPick(picked)
      }}
    />
  )

  const label = field.label.toLowerCase()
  const has = value !== ''
  return (
    <div>
      {touch ? picker(camera, true) : null}
      {picker(library, false)}
      <div className="flex items-center gap-3">
        {photo.url ? <Thumbnail url={photo.url} alt={altText({ field, row, schema })} size="size-24" /> : null}
        <div className="flex flex-wrap gap-2">
          {touch ? (
            <Button id={id} disabled={busy} onClick={() => camera.current?.click()}>
              {has ? `Retake ${label}` : `Take ${label}`}
            </Button>
          ) : null}
          {/* The field's label points at whichever button comes first. */}
          <Button id={touch ? undefined : id} disabled={busy} onClick={() => library.current?.click()}>
            {busy && !editing ? 'Preparing…' : has ? `Replace ${label}` : `Choose ${label}`}
          </Button>
          {has ? (
            <Button variant="ghost" disabled={busy} onClick={() => onChange('')}>
              Remove
            </Button>
          ) : null}
        </div>
      </div>
      {has && photo.why ? <p className="mt-1.5 text-xs text-muted">{unavailable(label, photo.why)}</p> : null}
      {unkept && has ? (
        <p className="mt-1.5 text-xs text-muted">
          This browser would not store the {label}, so it will be lost if the page closes before the next sync.
        </p>
      ) : null}
      {error && !editing ? (
        <p role="alert" className="mt-1.5 text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
      {editing ? (
        <PhotoEditor
          source={editing}
          label={label}
          correctColours={prefs.correctColours}
          onCorrectColours={(on) => appStore.setPrefs({ ...appStore.getState().prefs, correctColours: on })}
          busy={busy}
          error={error}
          onUse={(square) => void onUse(square)}
          onCancel={() => {
            // Not while the result is being stored: the form is about to be told its path.
            if (busy) return
            setError(null)
            setEditing(null)
          }}
        />
      ) : null}
    </div>
  )
}

/** Why a photo the record has is not shown, in a sentence. */
function unavailable(label: string, why: NonNullable<PhotoState['why']>): string {
  switch (why) {
    case 'anonymous':
      return `There is a ${label}. ${label[0].toUpperCase()}${label.slice(1)}s are shown with a GitHub token.`
    case 'missing':
      return `The ${label} file is missing from the repo.`
    case 'failed':
      return `The ${label} could not be loaded just now. It will be tried again.`
  }
}

/**
 * The record page's photo: large, because this is the one place there is room to see the stitches.
 * Lists show it small, in place of the colour glyph (`PhotoOrGlyph`).
 */
export function PhotoDisplay({ field, value, row, schema }: FieldDisplayProps) {
  const photo = usePhoto(value)
  if (value === '') return <span className="text-muted">—</span>
  if (photo.url) return <Thumbnail url={photo.url} alt={altText({ field, row, schema })} size="aspect-square w-full max-w-80" />
  if (photo.why) return <span className="text-sm text-muted">{unavailable(field.label.toLowerCase(), photo.why)}</span>
  return <span className="text-muted">…</span>
}
