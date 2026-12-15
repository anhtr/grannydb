// @vitest-environment jsdom
/**
 * The record form's Save on a new record. On a phone the list's "New …" button sits where Save sits on
 * the form, so a double tap opened the form and saved it at once, leaving a row of defaults behind.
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
    const notes = container.querySelector<HTMLTextAreaElement>('#f-squares-notes')!
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
      setter.call(notes, 'Two rounds of border')
      notes.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await submit()
    expect(save).toHaveBeenCalledTimes(1)
    expect(save.mock.calls[0][2]).toMatchObject({ notes: 'Two rounds of border' })
  })
})
