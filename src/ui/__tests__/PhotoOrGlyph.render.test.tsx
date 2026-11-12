// @vitest-environment jsdom
/**
 * What the screen does with a photo: the glyph until there are bytes, the photo once there are,
 * and the glyph for good without a token. The loader itself is tested in Node
 * (`photoLoader.test.ts`); here it is a fake whose answers the test chooses, and signing in is a
 * switch, so what is pinned is only the part React adds - when it asks, and what it draws.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { parseTableSchema } from '../../core/schema'
import type { PhotoResult } from '../../core/store'
import { requestPhoto } from '../../core/store'
import { PhotoOrGlyph } from '../photo/PhotoOrGlyph'
import { rendererFor } from '../fields'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let signedIn = true
vi.mock('../../app/hooks', async (original) => ({
  ...(await original<typeof import('../../app/hooks')>()),
  useCanEdit: () => signedIn,
}))

/** Each request, and the function that answers it. */
let asked: { path: string; answer: (result: PhotoResult) => void; cancelled: boolean }[]
vi.mock('../../core/store', async (original) => ({
  ...(await original<typeof import('../../core/store')>()),
  requestPhoto: vi.fn((path: string) => {
    let answer!: (result: PhotoResult) => void
    const result = new Promise<PhotoResult>((resolve) => {
      answer = resolve
    })
    const entry = { path, answer, cancelled: false }
    asked.push(entry)
    return {
      result,
      cancel: () => {
        entry.cancelled = true
      },
    }
  }),
}))

const PATH = 'data/images/squares/S012-a1b2c3d4e5f6.jpg'
const JPEG = new Uint8Array([0xff, 0xd8])

let container: HTMLDivElement
let root: Root

function render(node: React.ReactNode) {
  act(() => root.render(node))
}

function square(path = PATH) {
  render(<PhotoOrGlyph path={path} alt="Photo of square S012" size={32} fallback={<span data-glyph />} />)
}

const glyph = () => container.querySelector('[data-glyph]')
const image = () => container.querySelector('img')

async function answer(result: PhotoResult, index = asked.length - 1) {
  await act(async () => {
    asked[index].answer(result)
    await Promise.resolve()
  })
}

beforeEach(() => {
  signedIn = true
  asked = []
  let n = 0
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => `blob:photo-${++n}`, revokeObjectURL: vi.fn() }))
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  vi.mocked(requestPhoto).mockClear()
})

describe('photo or glyph', () => {
  it('draws the glyph at once, then the photo when its bytes arrive', async () => {
    square()
    expect(glyph()).not.toBeNull()
    expect(asked.map((a) => a.path)).toEqual([PATH])

    await answer({ bytes: JPEG })
    expect(glyph()).toBeNull()
    expect(image()?.getAttribute('src')).toBe('blob:photo-1')
    expect(image()?.getAttribute('alt')).toBe('Photo of square S012')
  })

  it('keeps the glyph when the photo cannot be had', async () => {
    square()
    await answer({ bytes: null, why: 'failed' })
    expect(glyph()).not.toBeNull()
    expect(image()).toBeNull()
  })

  it('without a token, draws the glyph and asks for nothing', () => {
    signedIn = false
    square()
    expect(glyph()).not.toBeNull()
    expect(requestPhoto).not.toHaveBeenCalled()
  })

  it('asks for nothing for a square with no photo', () => {
    square('')
    expect(glyph()).not.toBeNull()
    expect(requestPhoto).not.toHaveBeenCalled()
  })

  it('withdraws its request when it goes before the answer, and frees the photo when it goes after', async () => {
    square()
    act(() => root.render(null))
    expect(asked[0].cancelled).toBe(true)

    square()
    await answer({ bytes: JPEG })
    act(() => root.render(null))
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo-1')
  })

  it('never shows the old photo under a new path', async () => {
    square()
    await answer({ bytes: JPEG })
    square('data/images/squares/S012-ffffffffffff.jpg')
    expect(image()).toBeNull()
    expect(glyph()).not.toBeNull()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo-1')
  })
})

describe('photo on the record page', () => {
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
  const { Display } = rendererFor(field)

  it('says a photo exists but needs a token, rather than showing nothing', () => {
    signedIn = false
    render(<Display field={field} value={PATH} row={{ id: 'S012', photo: PATH }} schema={schema} />)
    expect(container.textContent).toContain('Photos are shown with a GitHub token')
  })

  it('says when the file is missing from the repo', async () => {
    render(<Display field={field} value={PATH} row={{ id: 'S012', photo: PATH }} schema={schema} />)
    await answer({ bytes: null, why: 'missing' })
    expect(container.textContent).toContain('missing from the repo')
  })
})
