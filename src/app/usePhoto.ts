import { useEffect, useRef, useState } from 'react'
import { appStore, requestPhoto } from '../core/store'
import type { PhotoMiss } from '../core/store'
import { useCanEdit } from './hooks'

export interface PhotoState {
  /** An object URL for an `<img>`, or null while loading and when there is nothing to show. */
  url: string | null
  status: 'none' | 'loading' | 'ready' | 'unavailable'
  /** With `unavailable`, why - so a page with room for a sentence can say which. */
  why?: Exclude<PhotoMiss, 'cancelled'>
}

const NONE: PhotoState = { url: null, status: 'none' }
const LOADING: PhotoState = { url: null, status: 'loading' }
const ANONYMOUS: PhotoState = { url: null, status: 'unavailable', why: 'anonymous' }

/**
 * A photo path as something an `<img>` can show.
 *
 * The bytes come through `requestPhoto` - this device's photo store, then the repo - and are
 * handed to the page as an object URL, never as a link to the repo: a photo taken a minute ago is
 * not in the repo yet, and one that is would need the token in a header, which an `<img src>`
 * cannot send. `unavailable` means there is nothing to draw and the caller shows its placeholder.
 * Without a token that is every photo (ADR 0052).
 *
 * `wanted` is how a long list loads lazily: pass whether the row is on screen, and nothing is read
 * or fetched until it is. Turning it off again withdraws a download that has not started, and does
 * *not* take away a photo that has arrived - a row scrolled back to should not flash its
 * placeholder. Turning it back on after a failure asks again, which is the retry.
 *
 * What is returned is checked against the path and sign-in it was loaded for, so a component whose
 * path has just changed never draws the last photo under the new name, even for one frame.
 *
 * The URL is revoked when the path changes, on signing out, and when the component goes, since each
 * one pins its bytes in memory for as long as it exists.
 */
export function usePhoto(path: string, wanted = true): PhotoState {
  // Signing in or out is the one change that decides whether a photo can be shown at all. The
  // commit and the repo are read at the moment of asking and are deliberately not dependencies:
  // every sync moves the commit, and no photo already on screen needs reloading for it.
  const signedIn = useCanEdit()
  const key = `${signedIn ? 1 : 0}:${path}`
  const [held, setHeld] = useState<{ key: string; photo: PhotoState } | null>(null)
  const url = useRef<string | null>(null)

  useEffect(
    () => () => {
      if (url.current) URL.revokeObjectURL(url.current)
      url.current = null
    },
    [key],
  )

  useEffect(() => {
    if (path === '' || !signedIn || !wanted || url.current) return
    const { config, token, snapshot } = appStore.getState()
    const request = requestPhoto(path, { config, token, commit: snapshot?.commit ?? null })
    let live = true
    void request.result.then((result) => {
      if (!live) return
      if (result.bytes) {
        url.current = URL.createObjectURL(new Blob([result.bytes as BlobPart], { type: 'image/jpeg' }))
        setHeld({ key, photo: { url: url.current, status: 'ready' } })
      } else if (result.why !== 'cancelled') {
        setHeld({ key, photo: { url: null, status: 'unavailable', why: result.why } })
      }
    })
    return () => {
      live = false
      request.cancel()
    }
  }, [key, path, signedIn, wanted])

  if (path === '') return NONE
  if (!signedIn) return ANONYMOUS
  return held?.key === key ? held.photo : LOADING
}
