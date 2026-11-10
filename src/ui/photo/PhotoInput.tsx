import { useRef, useState } from 'react'
import { imagePath, newImageToken } from '../../core/image'
import { appStore, putPhoto } from '../../core/store'
import { usePhoto } from '../../app/usePhoto'
import { Button } from '../components'
import type { FieldDisplayProps, FieldInputProps } from '../fields'
import { centreSquare, decodeImage } from './decode'
import { encodeSquare } from './encode'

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
 * The control for an `image` field: pick a picture, and the form's value becomes the repo path it
 * will be committed at.
 *
 * The order inside `onPick` is the part that matters. The bytes go into the device's photo store
 * **first** and only then does the form hear about the path, so there is no moment at which a path
 * exists whose bytes do not. The other order would leave a window - small, but real on a phone that
 * suspends tabs - in which a saved record points at a photo that was never kept, and that blocks
 * the next sync (`MissingPhotoError`). The cost of this order is the opposite leftover: bytes for a
 * form that is then cancelled. Those are harmless and are swept at the next start-up.
 *
 * Every pick makes a new path, including a replacement - see `core/image/paths.ts`.
 */
export function PhotoInput({ field, value, onChange, id, row, schema }: FieldInputProps) {
  const file = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The store had to fall back to memory, so this photo will not outlive the tab.
  const [unkept, setUnkept] = useState(false)
  const photo = usePhoto(value)

  const rowId = schema && row ? (row[schema.idField] ?? '') : ''
  if (!schema || rowId === '') {
    // An inline "+ New" form has no id until it is added, and the file is named after the id.
    return <p className="text-sm text-muted">Save this first, then add its photo from its own page.</p>
  }

  const onPick = async (picked: File) => {
    setBusy(true)
    setError(null)
    try {
      const bytes = await encodeSquare(centreSquare(await decodeImage(picked)))
      const path = imagePath(appStore.getState().config.dataDir, schema.table, rowId, newImageToken())
      setUnkept(!(await putPhoto(path, bytes)))
      onChange(path)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const label = field.label.toLowerCase()
  return (
    <div>
      <input
        ref={file}
        type="file"
        accept="image/*"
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
      <div className="flex items-center gap-3">
        {photo.url ? <Thumbnail url={photo.url} alt={altText({ field, row, schema })} size="size-24" /> : null}
        <div className="flex flex-wrap gap-2">
          <Button id={id} disabled={busy} onClick={() => file.current?.click()}>
            {busy ? 'Preparing…' : value === '' ? `Choose ${label}` : `Replace ${label}`}
          </Button>
          {value !== '' ? (
            <Button variant="ghost" disabled={busy} onClick={() => onChange('')}>
              Remove
            </Button>
          ) : null}
        </div>
      </div>
      {value !== '' && photo.status === 'missing' ? (
        <p className="mt-1.5 text-xs text-muted">This {label} is not stored on this device.</p>
      ) : null}
      {unkept && value !== '' ? (
        <p className="mt-1.5 text-xs text-muted">
          This browser would not store the {label}, so it will be lost if the page closes before the next sync.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-1.5 text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  )
}

export function PhotoDisplay({ field, value, row, schema }: FieldDisplayProps) {
  const photo = usePhoto(value)
  if (value === '') return <span className="text-muted">—</span>
  if (photo.url) return <Thumbnail url={photo.url} alt={altText({ field, row, schema })} size="size-40" />
  return <span className="text-muted">{photo.status === 'loading' ? '…' : 'Not stored on this device'}</span>
}
