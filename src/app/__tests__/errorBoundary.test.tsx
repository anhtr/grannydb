// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { ErrorBoundary } from '../ErrorBoundary'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function Broken(): never {
  throw new TypeError('cannot read the thing')
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  // React and the boundary both log a caught render error; the test only cares what is on screen.
  vi.spyOn(console, 'error').mockImplementation(() => {})
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.restoreAllMocks()
})

describe('ErrorBoundary', () => {
  it('shows the error instead of a blank page', () => {
    act(() =>
      root.render(
        <ErrorBoundary>
          <Broken />
        </ErrorBoundary>,
      ),
    )
    const text = container.textContent ?? ''
    expect(text).toContain('This screen could not be shown')
    expect(text).toContain('TypeError: cannot read the thing')
    expect(text).toContain('Reload')
  })

  it('says the whole app failed when it wraps the app', () => {
    act(() =>
      root.render(
        <ErrorBoundary whole>
          <Broken />
        </ErrorBoundary>,
      ),
    )
    expect(container.textContent).toContain('grannydb could not start')
  })

  it('renders its children when nothing throws', () => {
    act(() =>
      root.render(
        <ErrorBoundary>
          <p>fine</p>
        </ErrorBoundary>,
      ),
    )
    expect(container.textContent).toBe('fine')
  })
})
