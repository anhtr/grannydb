// @vitest-environment jsdom
/**
 * The photo control, with the canvas work stubbed out - jsdom has no canvas, and what is worth
 * pinning down here is not the pixels. It is the order of two writes: the bytes reach the device's
 * photo store before the form is told the path, so a saved record can never point at a photo that
 * was not kept.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import type { CsvRow } from '../../core/csv'
import { parseTableSchema } from '../../core/schema'
import { getPhoto } from '../../core/store'
import { rendererFor } from '../fields'
import { decodeImage } from '../photo/decode'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('../photo/decode', () => ({
  decodeImage: vi.fn(async () => ({})),
  centreSquare: (canvas: unknown) => canvas,
}))
vi.mock('../photo/encode', () => ({ encodeSquare: async () => new Uint8Array([0xff, 0xd8, 0x01]) }))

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

async function pick() {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!
  Object.defineProperty(input, 'files', { value: [new File(['x'], 'square.png', { type: 'image/png' })], configurable: true })
  act(() => {
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await settle()
}

const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent === label)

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

    await pick()

    expect(changes).toEqual([])
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('That file could not be read as a picture.')
    expect(button('Choose photo')?.disabled).toBe(false)
  })

  it('asks for the record to be saved first when it has no id to name the file after', () => {
    render()
    expect(container.querySelector('button')).toBeNull()
    expect(container.textContent).toContain('Save this first')
  })
})
