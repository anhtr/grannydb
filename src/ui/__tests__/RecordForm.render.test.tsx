// @vitest-environment jsdom
/**
 * The record form's Save on a new record. A tap, a double tap or a keyboard's Go key must not leave a
 * row behind that the person did not finish: neither one of bare defaults, nor the square saved
 * without the design being added inline, with the form then moving on to the next id.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { buildBundle } from '../../../scripts/build-data'
import { appStore } from '../../core/store'
import { RecordForm } from '../RecordForm'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const { bundle } = buildBundle('src/core/__tests__/fixtures/data')

let container: HTMLDivElement
let root: Root

beforeEach(async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('bundle.json')) return new Response(JSON.stringify(bundle), { status: 200 })
      throw new Error(`unexpected fetch: ${String(input)}`)
    }),
  )
  Element.prototype.scrollIntoView = vi.fn()
  await appStore.init()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => root.render(<RecordForm table="squares" />))
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function type(el: HTMLInputElement | HTMLTextAreaElement, text: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, text)
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function button(text: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)
  if (!found) throw new Error(`no button "${text}"`)
  return found
}

async function submit() {
  await act(async () => {
    container.querySelector('form')!.requestSubmit()
  })
}

describe('a new record', () => {
  it('is not saved when nothing on it has been filled in', async () => {
    const save = vi.spyOn(appStore, 'save').mockResolvedValue(undefined as never)
    await submit()
    expect(save).not.toHaveBeenCalled()
  })

  it('is saved once a field has been filled in', async () => {
    const save = vi.spyOn(appStore, 'save').mockResolvedValue(undefined as never)
    type(container.querySelector<HTMLTextAreaElement>('#f-squares-notes')!, 'Two rounds of border')
    await submit()
    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0][2]).toMatchObject({ notes: 'Two rounds of border' })
  })
})

describe('a new record with a half-made design inline', () => {
  async function startDesign() {
    type(container.querySelector<HTMLTextAreaElement>('#f-squares-notes')!, 'Two rounds of border')
    act(() => button('+ New design').click())
    const name = container.querySelector<HTMLInputElement>('#qc-designs-name')!
    type(name, '25 Towers')
    return name
  }

  // Android's keyboard can send Go as a key the browser does not call Enter, and the browser then
  // submits the record's form straight from the design's name box.
  it('adds the design, not the square, when the form is submitted from inside it', async () => {
    const save = vi.spyOn(appStore, 'save').mockResolvedValue(undefined as never)
    const name = await startDesign()
    act(() => name.focus())
    await submit()
    expect(save.mock.calls.map((c) => c[0])).toEqual(['designs'])
    expect(save.mock.calls[0][2]).toMatchObject({ name: '25 Towers' })
  })

  it('saves nothing when Save is pressed before the design is added or cancelled', async () => {
    const save = vi.spyOn(appStore, 'save').mockResolvedValue(undefined as never)
    await startDesign()
    act(() => (document.activeElement as HTMLElement | null)?.blur())
    await submit()
    expect(save).not.toHaveBeenCalled()
  })
})
