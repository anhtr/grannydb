// @vitest-environment jsdom
/**
 * The photo control, with the canvas work stubbed out - jsdom has no canvas, and what is worth
 * pinning down here is not the pixels. It is that a picked file cannot become a photo without
 * going through the editor, and the order of two writes after it: the bytes reach the device's
 * photo store before the form is told the path, so a saved record can never point at a photo that
 * was not kept.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import type { CsvRow } from '../../core/csv'
import { parseTableSchema } from '../../core/schema'
import { DEFAULT_PREFS } from '../../core/prefs'
import { appStore, getPhoto } from '../../core/store'
import { rendererFor } from '../fields'
import { decodeImage } from '../photo/decode'
import { encodeSquare } from '../photo/encode'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../photo/decode', async (original) => ({
  ...(await original<typeof import('../photo/decode')>()),
  decodeImage: vi.fn(async () => ({ width: 400, height: 300 })),
}))
// A form is only reachable with a token, and without one no photo is shown (ADR 0052).
vi.mock('../../app/hooks', async (original) => ({
  ...(await original<typeof import('../../app/hooks')>()),
  useCanEdit: () => true,
}))
// The same for the loader, which reads the token from the store: here a photo comes only from the
// device, where the control has just put it.
vi.mock('../../core/store', async (original) => {
  const store = await original<typeof import('../../core/store')>()
  return {
    ...store,
    requestPhoto: (path: string) => ({
      result: store.getPhoto(path).then((bytes) => (bytes ? { bytes } : { bytes: null, why: 'missing' as const })),
      cancel: () => {},
    }),
  }
})
vi.mock('../photo/encode',() => ({ encodeSquare: vi.fn(async () => new Uint8Array([0xff, 0xd8, 0x01])) }))
vi.mock('../photo/pixels', () => ({
  readPixels: () => ({ data: new Uint8ClampedArray(400 * 300 * 4), width: 400, height: 300 }),
  paintPicture: () => {},
  paintLoupe: () => {},
  paintSquare: () => {},
  straighten: (_pixels: unknown, _quad: unknown, size: number) => ({ straightened: size }),
}))

const schema = parseTableSchema({
  table: 'squares',
  file: 'data/squares.csv',
  label: 'Squares',
  labelSingular: 'Square',
  idField: 'id',
  fields: [
    { key: 'id', label: 'ID', type: 'id' },
    { key: 'photo', label: 'Photo', type: 'image' },
  ],
})
const field = schema.fields[1]

let container: HTMLDivElement
let root: Root
/** Each value the form was handed, with whether its bytes were already stored at that moment. */
let changes: { value: string; stored: Promise<boolean> }[]

function Harness({ row }: { row?: CsvRow }) {
  const [value, setValue] = useState('')
  const { Input } = rendererFor(field)
  return (
    <Input
      field={field}
      value={value}
      id="photo"
      row={row}
      schema={row ? schema : undefined}
      onChange={(next) => {
        changes.push({ value: next, stored: next === '' ? Promise.resolve(false) : getPhoto(next).then((b) => b !== null) })
        setValue(next)
      }}
    />
  )
}

/** Let the pick's chain of awaits, and the thumbnail's read of the store, run to the end. */
async function settle() {
  await act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve()
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

/** Choose a file, which opens the editor on it. `input` is which of the two pickers was used. */
async function choose(input = container.querySelector<HTMLInputElement>('input[type="file"]:not([capture])')!) {
  Object.defineProperty(input, 'files', { value: [new File(['x'], 'square.png', { type: 'image/png' })], configurable: true })
  act(() => {
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await settle()
}

/** Choose a file and accept the corners as they start. */
async function pick() {
  await choose()
  act(() => button('Use photo')!.click())
  await settle()
}

// The editor is drawn outside the control, over the whole page, so look there too.
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === label)
const editor = () => document.querySelector('[role="dialog"]')

function render(row?: CsvRow) {
  act(() => root.render(<Harness row={row} />))
}

beforeEach(() => {
  let n = 0
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => `blob:photo-${++n}`, revokeObjectURL: () => {} }))
  changes = []
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  vi.mocked(decodeImage).mockClear()
  vi.mocked(encodeSquare).mockClear()
  appStore.setPrefs(DEFAULT_PREFS)
})

describe('photo input', () => {
  it('stores the bytes before it gives the form a path named for the row', async () => {
    render({ id: 'S012' })
    expect(button('Choose photo')?.id).toBe('photo')

    await pick()

    expect(changes).toHaveLength(1)
    expect(changes[0].value).toMatch(/^data\/images\/squares\/S012-[0-9a-f]{12}\.jpg$/)
    expect(await changes[0].stored).toBe(true)
    expect(await getPhoto(changes[0].value)).toEqual(new Uint8Array([0xff, 0xd8, 0x01]))
  })

  it('puts every picked file through the editor, and stores what comes out of it', async () => {
    render({ id: 'S012' })
    await choose()

    // Nothing is stored and the form knows nothing until the corners are accepted.
    expect(editor()).not.toBeNull()
    expect(changes).toEqual([])
    expect(encodeSquare).not.toHaveBeenCalled()

    act(() => button('Use photo')!.click())
    await settle()

    // What is encoded is the editor's straightened square, not the file that was picked.
    expect(vi.mocked(encodeSquare).mock.calls[0][0]).toEqual({ straightened: 240 })
    expect(editor()).toBeNull()
    expect(changes).toHaveLength(1)
  })

  it('changes nothing when the editor is cancelled', async () => {
    render({ id: 'S012' })
    await choose()
    act(() => button('Cancel')!.click())
    await settle()

    expect(editor()).toBeNull()
    expect(changes).toEqual([])
    expect(encodeSquare).not.toHaveBeenCalled()
    expect(button('Choose photo')?.disabled).toBe(false)
  })

  it('keeps the editor open, with the reason in it, when the result cannot be encoded', async () => {
    vi.mocked(encodeSquare).mockRejectedValueOnce(new Error('This browser could not encode the photo.'))
    render({ id: 'S012' })
    await pick()

    expect(changes).toEqual([])
    expect(editor()?.querySelector('[role="alert"]')?.textContent).toBe('This browser could not encode the photo.')
    // The corners are still there to try again with.
    act(() => button('Use photo')!.click())
    await settle()
    expect(changes).toHaveLength(1)
    expect(editor()).toBeNull()
  })

  it('remembers on this device whether colours are corrected', async () => {
    render({ id: 'S012' })
    await choose()
    const toggle = () => document.querySelector<HTMLInputElement>('[role="dialog"] input[type="checkbox"]')!
    expect(toggle().checked).toBe(false)
    act(() => toggle().click())
    expect(appStore.getState().prefs.correctColours).toBe(true)
    act(() => button('Cancel')!.click())

    // The next photo starts with it on.
    await choose()
    expect(toggle().checked).toBe(true)
  })

  it('offers the camera only where there is a finger to press it', async () => {
    render({ id: 'S012' })
    expect(button('Take photo')).toBeUndefined()
    expect(container.querySelector('input[capture]')).toBeNull()
    act(() => root.unmount())

    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(any-pointer: coarse)' }))
    root = createRoot(container)
    render({ id: 'S012' })
    // The camera comes first and is what the field's label points at; choosing a file is still there.
    expect(button('Take photo')?.id).toBe('photo')
    expect(button('Choose photo')?.id).toBe('')
    const camera = container.querySelector<HTMLInputElement>('input[capture]')!
    expect(camera.getAttribute('capture')).toBe('environment')

    // A picture from the camera goes the same way as any other.
    await choose(camera)
    act(() => button('Use photo')!.click())
    await settle()
    expect(changes).toHaveLength(1)
    expect(button('Retake photo')).toBeDefined()
    expect(button('Replace photo')).toBeDefined()
  })

  it('shows what was picked, and offers to replace or remove it', async () => {
    render({ id: 'S012' })
    await pick()

    const image = container.querySelector('img')!
    expect(image.getAttribute('alt')).toBe('Photo of square S012')
    expect(image.getAttribute('src')).toMatch(/^blob:photo-/)
    expect(button('Replace photo')).toBeDefined()

    act(() => button('Remove')!.click())
    await settle()
    expect(changes.at(-1)?.value).toBe('')
    expect(container.querySelector('img')).toBeNull()
    expect(button('Choose photo')).toBeDefined()
  })

  it('gives a replacement a new path rather than writing over the old one', async () => {
    render({ id: 'S012' })
    await pick()
    await pick()

    expect(changes).toHaveLength(2)
    expect(changes[1].value).not.toBe(changes[0].value)
    // The first photo is still there for an Undo; the start-up sweep is what removes it.
    expect(await getPhoto(changes[0].value)).not.toBeNull()
  })

  it('says why and changes nothing when the file is not a picture', async () => {
    vi.mocked(decodeImage).mockRejectedValueOnce(new Error('That file could not be read as a picture.'))
    render({ id: 'S012' })

    await choose()

    expect(changes).toEqual([])
    expect(editor()).toBeNull()
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('That file could not be read as a picture.')
    expect(button('Choose photo')?.disabled).toBe(false)
  })

  it('asks for the record to be saved first when it has no id to name the file after', () => {
    render()
    expect(container.querySelector('button')).toBeNull()
    expect(container.textContent).toContain('Save this first')
  })
})
