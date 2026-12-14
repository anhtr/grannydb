// @vitest-environment jsdom
/**
 * The photo editor's behaviour, with its canvas calls replaced - jsdom has no canvas, and the
 * arithmetic those calls wrap is tested in Node (`core/__tests__/imageWarp.test.ts`). What is left
 * is what a person does to it: which marker moves and how far, what the keyboard can do, and when
 * "Use photo" is refused and says why.
 *
 * The picture is 400 × 300 of dark grey with a white patch in its top left corner and a black one
 * in its top right, which is where the two colour markers start.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import type { ChannelLuts, PhotoPageReading, Quad, Shading } from '../../core/image'
import { readPhotoPage } from '../../core/image'
import { PhotoEditor } from '../photo/PhotoEditor'
import { paintLoupe, paintSquare, straighten } from '../photo/pixels'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

/** No photo page in the picture, unless a test says otherwise: finding one is tested in Node (`photoPage.test.ts`). */
const NO_PAGE: PhotoPageReading = { pageProblem: 'No photo page found.', quad: null, squareFound: false, shading: null }
vi.mock('../../core/image', async (original) => ({
  ...(await original<typeof import('../../core/image')>()),
  readPhotoPage: vi.fn(() => NO_PAGE),
}))

vi.mock('../photo/pixels', () => {
  const width = 400
  const height = 300
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const byte = y < 60 && x < 60 ? 235 : y < 60 && x >= 340 ? 25 : 60
      data.set([byte, byte, byte, 255], (y * width + x) * 4)
    }
  }
  return {
    readPixels: () => ({ data, width, height }),
    paintPicture: vi.fn(),
    paintLoupe: vi.fn(),
    paintSquare: vi.fn(),
    straighten: vi.fn((_pixels: unknown, _quad: Quad, size: number) => ({ width: size, height: size })),
  }
})

const source = { width: 400, height: 300 } as HTMLCanvasElement

let container: HTMLDivElement
let root: Root
let used: unknown[]
let cancelled: number

function Harness({ correct = false }: { correct?: boolean }) {
  const [on, setOn] = useState(correct)
  return (
    <PhotoEditor
      source={source}
      label="photo"
      correctColours={on}
      onCorrectColours={setOn}
      onUse={(result) => used.push(result)}
      onCancel={() => cancelled++}
    />
  )
}

function render(correct = false) {
  act(() => root.render(<Harness correct={correct} />))
  // Where the picture is on the "screen": drawn at its own size, away from the origin, so a
  // pointer position and a picture position are different numbers.
  const stage = document.querySelector('[role="dialog"] canvas')!.parentElement!
  stage.getBoundingClientRect = () =>
    ({ left: 10, top: 20, width: 400, height: 300, right: 410, bottom: 320, x: 10, y: 20, toJSON: () => ({}) }) as DOMRect
}

const handle = (name: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === label)!
const status = () => document.querySelector('[role="status"]')!.textContent
/** Where a marker is, in the picture's pixels, read back from where it is drawn. */
const at = (name: string) => ({
  x: Math.round((parseFloat(handle(name).style.left) / 100) * 400 * 100) / 100,
  y: Math.round((parseFloat(handle(name).style.top) / 100) * 300 * 100) / 100,
})

function key(name: string, k: string, shiftKey = false) {
  act(() => {
    handle(name).dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true, cancelable: true }))
  })
}

function pointer(name: string, type: string, clientX: number, clientY: number) {
  act(() => {
    handle(name).dispatchEvent(new MouseEvent(type, { clientX, clientY, button: 0, bubbles: true, cancelable: true }))
  })
}

const lastStraighten = () =>
  vi.mocked(straighten).mock.calls.at(-1) as unknown as [unknown, Quad, number, ChannelLuts | undefined, Shading | undefined]

/** Let the editor's look for the photo page, which waits for the dialog to be drawn, run. */
async function looked() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

const FOUND_QUAD: Quad = [
  { x: 110, y: 40 },
  { x: 300, y: 50 },
  { x: 290, y: 250 },
  { x: 100, y: 240 },
]
const SHADING = { pageFromPhoto: [1, 0, 0, 0, 1, 0, 0, 0, 1] } as unknown as Shading
const onPage = (over: Partial<PhotoPageReading> = {}): PhotoPageReading => ({
  pageProblem: null,
  quad: FOUND_QUAD,
  squareFound: true,
  shading: { ok: true, shading: SHADING },
  ...over,
})

beforeEach(() => {
  used = []
  cancelled = 0
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.clearAllMocks()
})

describe('photo editor', () => {
  it('opens as a dialog over the page with a marker for each corner, and focus on the dialog', () => {
    render()
    const dialog = document.querySelector('[role="dialog"]')!
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent).toBe('Mark the four corners')
    expect(document.activeElement).toBe(dialog)
    // Outside the form that opened it, so nothing in it can submit that form.
    expect(container.contains(dialog)).toBe(false)

    expect(at('Top left corner')).toEqual({ x: 80, y: 30 })
    expect(at('Top right corner')).toEqual({ x: 320, y: 30 })
    expect(at('Bottom right corner')).toEqual({ x: 320, y: 270 })
    expect(at('Bottom left corner')).toEqual({ x: 80, y: 270 })
    expect(handle('White dot')).toBeNull()
    expect(button('Use photo').disabled).toBe(false)
    expect(status()).toBe('')
  })

  it('hands back the square inside the corners, as many pixels across as its longest edge', () => {
    render()
    act(() => button('Use photo').click())

    const [, quad, size, luts] = lastStraighten()
    expect(quad).toEqual([{ x: 80, y: 30 }, { x: 320, y: 30 }, { x: 320, y: 270 }, { x: 80, y: 270 }])
    expect(size).toBe(240)
    expect(luts).toBeUndefined()
    expect(used).toEqual([{ width: 240, height: 240 }])
  })

  it('moves a corner with the arrow keys, further with Shift, and never off the picture', () => {
    render()
    key('Top left corner', 'ArrowRight')
    key('Top left corner', 'ArrowDown')
    expect(at('Top left corner')).toEqual({ x: 81, y: 31 })
    key('Top left corner', 'ArrowLeft', true)
    expect(at('Top left corner')).toEqual({ x: 71, y: 31 })
    for (let i = 0; i < 5; i++) key('Top left corner', 'ArrowUp', true)
    expect(at('Top left corner')).toEqual({ x: 71, y: 0 })
    // The other corners stayed where they were.
    expect(at('Top right corner')).toEqual({ x: 320, y: 30 })

    act(() => button('Use photo').click())
    expect(lastStraighten()[1][0]).toEqual({ x: 71, y: 0 })
  })

  it('keeps the arrow keys for the marker rather than letting them scroll the dialog', () => {
    render()
    const event = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
    act(() => {
      handle('Top left corner').dispatchEvent(event)
    })
    expect(event.defaultPrevented).toBe(true)
  })

  it('drags a corner by as far as the pointer moves, from wherever on the marker it was taken hold of', () => {
    render()
    // The corner is at (80, 30) in the picture, so (90, 50) on the screen. Take hold 8 off centre.
    pointer('Top left corner', 'pointerdown', 98, 58)
    expect(at('Top left corner')).toEqual({ x: 80, y: 30 })
    pointer('Top left corner', 'pointermove', 118, 48)
    expect(at('Top left corner')).toEqual({ x: 100, y: 20 })
    // Past the edge of the picture: held at the edge.
    pointer('Top left corner', 'pointermove', -50, 48)
    expect(at('Top left corner')).toEqual({ x: 0, y: 20 })
    pointer('Top left corner', 'pointerup', -50, 48)
    // Let go: a pointer passing over the marker afterwards moves nothing.
    pointer('Top left corner', 'pointermove', 200, 200)
    expect(at('Top left corner')).toEqual({ x: 0, y: 20 })
  })

  it('shows what is under a marker while it is dragged or moved by key, and not otherwise', () => {
    render()
    const loupe = () => document.querySelectorAll('[role="dialog"] canvas').length === 3
    expect(loupe()).toBe(false)

    pointer('Bottom right corner', 'pointerdown', 330, 290)
    expect(loupe()).toBe(true)
    pointer('Bottom right corner', 'pointermove', 320, 280)
    expect(vi.mocked(paintLoupe).mock.calls.at(-1)?.[2]).toEqual({ x: 310, y: 260 })
    pointer('Bottom right corner', 'pointerup', 320, 280)
    expect(loupe()).toBe(false)

    key('Top left corner', 'ArrowRight')
    expect(loupe()).toBe(true)
    expect(vi.mocked(paintLoupe).mock.calls.at(-1)?.[2]).toEqual({ x: 81, y: 30 })
  })

  it('refuses corners that are crossed over, says why, and stops redrawing the result', () => {
    render()
    const drawn = vi.mocked(paintSquare).mock.calls.length
    // Top left dragged past top right.
    pointer('Top left corner', 'pointerdown', 90, 50)
    pointer('Top left corner', 'pointermove', 390, 50)
    pointer('Top left corner', 'pointerup', 390, 50)

    expect(status()).toMatch(/crossed over/)
    const use = button('Use photo')
    expect(use.disabled).toBe(true)
    expect(document.getElementById(use.getAttribute('aria-describedby')!)?.textContent).toMatch(/crossed over/)
    act(() => use.click())
    expect(used).toEqual([])
    // Redrawn while the corner was still on its own side, not once it had crossed.
    const after = vi.mocked(paintSquare).mock.calls
    expect(after.length).toBeGreaterThanOrEqual(drawn)
    expect((after.at(-1)?.[2] as Quad)[0].x).toBeLessThan(320)

    pointer('Top left corner', 'pointerdown', 390, 50)
    pointer('Top left corner', 'pointermove', 90, 50)
    expect(status()).toBe('')
    expect(button('Use photo').disabled).toBe(false)
  })

  it('adds the two colour markers when correction is turned on, and corrects from what they are on', () => {
    render()
    act(() => document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click())

    expect(at('White dot')).toEqual({ x: 24, y: 24 })
    expect(at('Black dot')).toEqual({ x: 376, y: 24 })
    expect(status()).toBe('')

    act(() => button('Use photo').click())
    const luts = lastStraighten()[3]!
    // The white patch (235) and the black patch (25) go to the fixed targets.
    expect(luts[0][235]).toBe(240)
    expect(luts[2][25]).toBe(32)
    // And the preview was drawn with the same table.
    expect(vi.mocked(paintSquare).mock.calls.at(-1)?.[3]).toBe(luts)
  })

  it('refuses to correct from a white marker that is not on anything white', () => {
    render(true)
    // Four big steps down takes it off the white patch onto the grey around it.
    for (let i = 0; i < 4; i++) key('White dot', 'ArrowDown', true)
    expect(at('White dot')).toEqual({ x: 24, y: 64 })

    expect(status()).toMatch(/nearly the same colour/)
    expect(button('Use photo').disabled).toBe(true)
    // The result is still shown, uncorrected, rather than with a correction that is wrong.
    expect(vi.mocked(paintSquare).mock.calls.at(-1)?.[3]).toBeUndefined()

    // Turning correction off is the other way out.
    act(() => document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click())
    expect(handle('White dot')).toBeNull()
    expect(button('Use photo').disabled).toBe(false)
  })

  it('closes without a result on Cancel and on Escape', () => {
    render()
    act(() => button('Cancel').click())
    expect(cancelled).toBe(1)
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    })
    expect(cancelled).toBe(2)
    expect(used).toEqual([])
  })

  it('offers the photo page to print when there is none in the picture', async () => {
    render()
    await looked()
    const link = [...document.querySelectorAll('a')].find((a) => a.textContent === 'Print the photo page')!
    expect(link.getAttribute('href')).toMatch(/photo-page\.pdf$/)
    // And the corners are where they always started.
    expect(at('Top left corner')).toEqual({ x: 80, y: 30 })
  })
})

describe('photo editor on the photo page', () => {
  it('puts the corners on the square it found, and corrects colours from the page without the dots', async () => {
    vi.mocked(readPhotoPage).mockReturnValueOnce(onPage())
    // The device's setting for the dots is off; the page's correction is on regardless.
    render(false)
    await looked()

    expect(document.body.textContent).toMatch(/Found the photo page and the square/)
    expect(at('Top left corner')).toEqual({ x: 110, y: 40 })
    expect(at('Bottom left corner')).toEqual({ x: 100, y: 240 })
    expect(handle('White dot')).toBeNull()
    expect(document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(true)

    act(() => button('Use photo').click())
    const [, quad, , luts, shading] = lastStraighten()
    expect(quad).toEqual(FOUND_QUAD)
    expect(luts).toBeUndefined()
    expect(shading).toBe(SHADING)
  })

  it('still lets the corners be moved before the photo is used', async () => {
    vi.mocked(readPhotoPage).mockReturnValueOnce(onPage())
    render()
    await looked()
    key('Top left corner', 'ArrowLeft', true)
    act(() => button('Use photo').click())
    expect(lastStraighten()[1][0]).toEqual({ x: 100, y: 40 })
  })

  it('leaves a corner the person has already moved where they put it', async () => {
    vi.mocked(readPhotoPage).mockReturnValueOnce(onPage())
    render()
    key('Top left corner', 'ArrowRight')
    await looked()
    expect(at('Top left corner')).toEqual({ x: 81, y: 30 })
  })

  it('starts the corners on the frame, and says so, when the square was not found', async () => {
    vi.mocked(readPhotoPage).mockReturnValueOnce(onPage({ squareFound: false }))
    render()
    await looked()
    expect(document.body.textContent).toMatch(/not the square on it/)
    expect(at('Top right corner')).toEqual({ x: 300, y: 50 })
  })

  it('refuses a correction the page could not give, and can be used uncorrected instead', async () => {
    vi.mocked(readPhotoPage).mockReturnValueOnce(onPage({ shading: { ok: false, reason: 'The paper is too bright.' } }))
    render()
    await looked()
    expect(status()).toBe('The paper is too bright.')
    expect(button('Use photo').disabled).toBe(true)

    act(() => document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click())
    expect(status()).toBe('')
    act(() => button('Use photo').click())
    expect(lastStraighten()[4]).toBeUndefined()
    expect(used).toHaveLength(1)
  })
})
