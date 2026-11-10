import { useEffect, useState } from 'react'
import { getPhoto } from '../core/store'

export interface PhotoState {
  /** An object URL for an `<img>`, or null while loading and when there is nothing to show. */
  url: string | null
  status: 'none' | 'loading' | 'ready' | 'missing'
}

const NONE: PhotoState = { url: null, status: 'none' }
const LOADING: PhotoState = { url: null, status: 'loading' }
const MISSING: PhotoState = { url: null, status: 'missing' }

/**
 * A photo path as something an `<img>` can show.
 *
 * The bytes come from this device's photo store and are handed to the page as an object URL, never
 * as a link to the repo: a photo taken a minute ago is not in the repo yet, and one that is would
 * need the token in a header, which an `<img src>` cannot send. `missing` means the store does not
 * have it - the caller shows its placeholder.
 *
 * The URL is revoked when the path changes or the component goes, since each one pins its bytes in
 * memory for as long as it exists.
 */
export function usePhoto(path: string): PhotoState {
  const [state, setState] = useState<PhotoState>(path === '' ? NONE : LOADING)

  useEffect(() => {
    if (path === '') {
      setState(NONE)
      return
    }
    let live = true
    let url: string | null = null
    setState(LOADING)
    void getPhoto(path).then((bytes) => {
      if (!live) return
      if (!bytes) {
        setState(MISSING)
        return
      }
      url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'image/jpeg' }))
      setState({ url, status: 'ready' })
    })
    return () => {
      live = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [path])

  return state
}
