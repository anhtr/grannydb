import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'

/**
 * Whether an element is on screen, or about to be: within `margin` of the viewport.
 *
 * This is what makes the Squares list fetch photos lazily. The list is not virtualised - all four
 * hundred rows are in the page - so "load what is visible" has to be asked of each row, and an
 * `IntersectionObserver` is the browser's answer that costs nothing while nothing scrolls. The
 * margin starts a download a little before its row arrives, so a steady scroll finds photos ready.
 *
 * It goes false again when the element leaves, and that is deliberate: it is how a row flicked
 * past withdraws its place in the download queue (`usePhoto`). A photo that has already arrived is
 * kept by `usePhoto`, not by this. Before the first answer it is false. Where there is no
 * `IntersectionObserver` at all (jsdom) it is true, so in tests every row behaves as if in view.
 */
export function useOnScreen<T extends Element>(margin = '200px'): [RefObject<T | null>, boolean] {
  const ref = useRef<T>(null)
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    const element = ref.current
    if (!element || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        const last = entries[entries.length - 1]
        if (last) setVisible(last.isIntersecting)
      },
      { rootMargin: margin },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [margin])
  return [ref, visible]
}
