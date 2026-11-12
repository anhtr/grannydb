import { GitHubError, readBytesAt } from '../github'
import type { RepoConfig } from '../github'
import { photoKey } from '../image'
import { getPhoto, putPhoto } from './photos'

/**
 * Getting a photo's bytes for the screen: from this device if it has them, from the repo if not.
 *
 * `photos.ts` is where the bytes are kept; this is how they get there when another device took the
 * photo. The shape is a **read-through cache**: ask the store, and on a miss fetch, keep, and
 * answer - so the second time anything wants the same photo it is a local read, on this visit or
 * any later one. Because a photo's path is written once (ADR 0046) there is nothing to
 * invalidate: bytes kept under a path are right for as long as anything points at that path, and
 * the start-up sweep removes them when nothing does.
 *
 * A list of four hundred squares makes that less simple than it sounds, and each of the rules
 * below exists because of the list:
 *
 *   - **At most `PHOTO_DOWNLOADS` at a time.** The rest wait in a queue, in the order they were
 *     asked for. Four hundred requests fired at once is what GitHub's abuse limits are for, and on
 *     a phone it starves the request the user is actually waiting on.
 *   - **A request can be withdrawn.** A row scrolled past before its turn came is taken out of the
 *     queue, so flicking to the bottom of the list downloads the bottom, not everything on the
 *     way. A download already started is left to finish and is kept: the bytes are paid for.
 *   - **One download per photo**, however many places ask (*single flight*). The second asker
 *     joins the first's download.
 *   - **A failure stops the queue for a while** (`PHOTO_RETRY_AFTER_MS`), not just the one
 *     download. Offline, signed out by GitHub, or rate limited, the next request would fail the
 *     same way; a *circuit breaker* fails them at once and tries again later instead of working
 *     through four hundred timeouts.
 *   - **A file that is not there is remembered as such**, for the commit it was looked for at (a
 *     *negative cache*). It is a broken pointer, the data check already reports it, and asking
 *     again on every scroll would not fix it. A later commit may have the file, so it is asked
 *     again then.
 *
 * **Nothing without a token**, not even a photo this device already holds. Showing held bytes
 * would cost nothing, but it would make what a signed-out visitor sees depend on what the device
 * happened to download before, and the rule the owner set is simpler than that: with a token,
 * photos; without one, colour glyphs. See ADR 0052.
 *
 * Built by `createPhotoLoader` from the four things it touches, so that every rule above is tested
 * in Node against fakes, with no network, no IndexedDB and no clock.
 */

/** Downloads in flight at once. The same number as blob uploads in a commit (`commit.ts`). */
export const PHOTO_DOWNLOADS = 4

/** How long downloads stay stopped after one fails for any reason but the file being absent. */
export const PHOTO_RETRY_AFTER_MS = 60_000

/** Where the repo is and who is asking: read off the app's state at the moment of asking. */
export interface PhotoSource {
  config: RepoConfig
  token: string | null
  /** The commit the data on screen was read at; the photo is fetched at the same one. */
  commit: string | null
}

/**
 * Why there are no bytes.
 *
 *   - `anonymous`: there is no token, so no photo is shown.
 *   - `missing`: the repo has no file at that path.
 *   - `failed`: it could not be fetched this time. Worth asking again later.
 *   - `cancelled`: whoever asked withdrew before the download began.
 */
export type PhotoMiss = 'anonymous' | 'missing' | 'failed' | 'cancelled'

export type PhotoResult = { bytes: Uint8Array } | { bytes: null; why: PhotoMiss }

export interface PhotoRequest {
  result: Promise<PhotoResult>
  /** Stop wanting it. Safe to call at any point, and more than once. */
  cancel: () => void
}

type SignedIn = { config: RepoConfig; token: string; commit: string }

export interface PhotoLoaderDeps {
  /** The device's copy, or null. */
  local: (path: string) => Promise<Uint8Array | null>
  keep: (path: string, bytes: Uint8Array) => Promise<unknown>
  /** The repo's copy. Rejects with a `GitHubError` whose `isNotFound` is true when there is none. */
  remote: (path: string, source: SignedIn) => Promise<Uint8Array>
  now: () => number
}

interface Job {
  key: string
  path: string
  source: SignedIn
  /** How many askers are still waiting on it. */
  waiters: number
  started: boolean
  done: Promise<PhotoResult>
  settle: (result: PhotoResult) => void
}

const miss = (why: PhotoMiss): PhotoResult => ({ bytes: null, why })

export function createPhotoLoader(deps: PhotoLoaderDeps): { request: (path: string, source: PhotoSource) => PhotoRequest } {
  /** Every download that is queued or running, by photo key - what a second asker joins. */
  const jobs = new Map<string, Job>()
  /** The ones not started yet, oldest first. */
  const queue: Job[] = []
  /** Photo key → the commit its file was found to be absent at. */
  const gone = new Map<string, string>()
  let running = 0
  let pausedUntil = 0

  const download = async (job: Job): Promise<PhotoResult> => {
    // Checked again here, not only when the job was queued: the failure that stops the queue
    // usually happens while the jobs behind it are already waiting.
    if (deps.now() < pausedUntil) return miss('failed')
    try {
      const bytes = await deps.remote(job.path, job.source)
      await deps.keep(job.path, bytes)
      return { bytes }
    } catch (error) {
      if (error instanceof GitHubError && error.isNotFound) {
        gone.set(job.key, job.source.commit)
        return miss('missing')
      }
      pausedUntil = deps.now() + PHOTO_RETRY_AFTER_MS
      return miss('failed')
    }
  }

  const pump = (): void => {
    while (running < PHOTO_DOWNLOADS && queue.length > 0) {
      const job = queue.shift()!
      job.started = true
      running++
      void download(job).then((result) => {
        running--
        jobs.delete(job.key)
        job.settle(result)
        pump()
      })
    }
  }

  const join = (path: string, source: SignedIn): Job => {
    const key = photoKey(path)
    let job = jobs.get(key)
    if (!job) {
      let settle!: (result: PhotoResult) => void
      const done = new Promise<PhotoResult>((resolve) => {
        settle = resolve
      })
      job = { key, path, source, waiters: 0, started: false, done, settle }
      jobs.set(key, job)
      queue.push(job)
    }
    job.waiters++
    return job
  }

  const leave = (job: Job): void => {
    job.waiters--
    if (job.waiters > 0 || job.started) return
    queue.splice(queue.indexOf(job), 1)
    jobs.delete(job.key)
    job.settle(miss('cancelled'))
  }

  return {
    request(path, source) {
      let cancelled = false
      let job: Job | null = null
      const result = (async (): Promise<PhotoResult> => {
        const { config, token, commit } = source
        if (!token) return miss('anonymous')
        const held = await deps.local(path)
        if (held) return { bytes: held }
        if (cancelled) return miss('cancelled')
        // With a token the data was read through the API, which always knows its commit. A
        // snapshot without one has nothing to pin the read to, so it is not attempted.
        if (!commit) return miss('failed')
        if (gone.get(photoKey(path)) === commit) return miss('missing')
        if (deps.now() < pausedUntil) return miss('failed')
        job = join(path, { config, token, commit })
        pump()
        return job.done
      })()
      return {
        result,
        cancel: () => {
          if (cancelled) return
          cancelled = true
          if (job) leave(job)
        },
      }
    },
  }
}

const loader = createPhotoLoader({
  local: getPhoto,
  keep: putPhoto,
  remote: (path, source) => readBytesAt(source.config, source.token, source.commit, path),
  now: Date.now,
})

/** A photo's bytes for the screen. The one loader the app shares, so the limits above are global. */
export const requestPhoto = loader.request
