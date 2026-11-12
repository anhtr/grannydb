/**
 * Fetching photos for the screen: the read-through cache in front of the repo, and the rules a
 * list of four hundred squares needs from it. Every dependency is a fake, so each rule is pinned
 * without a network, IndexedDB or a clock.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG } from '../github/config'
import { GitHubError, NetworkError } from '../github/client'
import { createPhotoLoader, PHOTO_DOWNLOADS, PHOTO_RETRY_AFTER_MS } from '../store/photoLoader'
import type { PhotoSource } from '../store/photoLoader'

const SIGNED_IN: PhotoSource = { config: DEFAULT_CONFIG, token: 'secret', commit: 'c1' }
const path = (n: number) => `data/images/squares/S${String(n).padStart(3, '0')}-00000000000${n % 10}.jpg`

/** A repo whose downloads finish only when the test says so. */
function harness(options: { held?: string[]; absent?: string[] } = {}) {
  let clock = 0
  const stored = new Map<string, Uint8Array>((options.held ?? []).map((p) => [p, new Uint8Array([1])]))
  const started: string[] = []
  const pending = new Map<string, { resolve: (b: Uint8Array) => void; reject: (e: unknown) => void }>()
  const loader = createPhotoLoader({
    local: async (p) => stored.get(p) ?? null,
    keep: async (p, bytes) => void stored.set(p, bytes),
    remote: (p, source) => {
      started.push(`${p}@${source.commit}`)
      if (options.absent?.includes(p)) {
        return Promise.reject(new GitHubError('Not Found', 404, p))
      }
      return new Promise((resolve, reject) => pending.set(p, { resolve, reject }))
    },
    now: () => clock,
  })
  return {
    loader,
    stored,
    started,
    finish: (p: string) => pending.get(p)!.resolve(new Uint8Array([2])),
    fail: (p: string) => pending.get(p)!.reject(new NetworkError(p)),
    advance: (ms: number) => void (clock += ms),
  }
}

/** Let queued microtasks - the store reads and the hand-offs between downloads - run out. */
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

describe('photo loader', () => {
  it('shows nothing without a token, not even a photo the device holds', async () => {
    const h = harness({ held: [path(1)] })
    const result = await h.loader.request(path(1), { ...SIGNED_IN, token: null }).result
    expect(result).toEqual({ bytes: null, why: 'anonymous' })
    expect(h.started).toEqual([])
  })

  it('answers from the device when it can, and makes no request', async () => {
    const h = harness({ held: [path(1)] })
    expect((await h.loader.request(path(1), SIGNED_IN).result).bytes).toEqual(new Uint8Array([1]))
    expect(h.started).toEqual([])
  })

  it('fetches a photo the device does not hold at the snapshot commit, and keeps it', async () => {
    const h = harness()
    const request = h.loader.request(path(1), SIGNED_IN)
    await flush()
    expect(h.started).toEqual([`${path(1)}@c1`])
    h.finish(path(1))
    expect((await request.result).bytes).toEqual(new Uint8Array([2]))
    expect(h.stored.get(path(1))).toEqual(new Uint8Array([2]))

    // The second time it is a read from the device.
    await h.loader.request(path(1), SIGNED_IN).result
    expect(h.started).toHaveLength(1)
  })

  it(`runs at most ${PHOTO_DOWNLOADS} downloads at once, and starts the next as one finishes`, async () => {
    const h = harness()
    for (let i = 0; i < 6; i++) h.loader.request(path(i), SIGNED_IN)
    await flush()
    expect(h.started).toHaveLength(PHOTO_DOWNLOADS)

    h.finish(path(0))
    await flush()
    expect(h.started).toHaveLength(PHOTO_DOWNLOADS + 1)
    expect(h.started.at(-1)).toBe(`${path(4)}@c1`)
  })

  it('takes a withdrawn request out of the queue, but lets a started one finish', async () => {
    const h = harness()
    const requests = Array.from({ length: 6 }, (_, i) => h.loader.request(path(i), SIGNED_IN))
    await flush()

    requests[4].cancel()
    requests[0].cancel()
    expect(await requests[4].result).toEqual({ bytes: null, why: 'cancelled' })

    h.finish(path(0))
    await flush()
    // Path 4 was skipped; path 5 took the free slot.
    expect(h.started.at(-1)).toBe(`${path(5)}@c1`)
    // The download that had started was kept, though no one is waiting for it.
    expect(h.stored.has(path(0))).toBe(true)
  })

  it('downloads a photo once however many places ask for it', async () => {
    const h = harness()
    const a = h.loader.request(path(1), SIGNED_IN)
    const b = h.loader.request(path(1), SIGNED_IN)
    await flush()
    expect(h.started).toHaveLength(1)

    // One asker leaving does not cancel it for the other.
    a.cancel()
    h.finish(path(1))
    expect((await b.result).bytes).toEqual(new Uint8Array([2]))
  })

  it('stops downloading for a while after a failure, then tries again', async () => {
    const h = harness()
    const first = Array.from({ length: 5 }, (_, i) => h.loader.request(path(i), SIGNED_IN))
    await flush()
    h.fail(path(0))
    expect(await first[0].result).toEqual({ bytes: null, why: 'failed' })

    // The one waiting behind it fails at once instead of trying.
    expect(await first[4].result).toEqual({ bytes: null, why: 'failed' })
    expect(h.started).toHaveLength(PHOTO_DOWNLOADS)
    expect(await h.loader.request(path(9), SIGNED_IN).result).toEqual({ bytes: null, why: 'failed' })

    h.advance(PHOTO_RETRY_AFTER_MS)
    void h.loader.request(path(9), SIGNED_IN)
    await flush()
    expect(h.started.at(-1)).toBe(`${path(9)}@c1`)
  })

  it('remembers a file the repo does not have, until the commit moves', async () => {
    const h = harness({ absent: [path(1)] })
    expect(await h.loader.request(path(1), SIGNED_IN).result).toEqual({ bytes: null, why: 'missing' })
    expect(await h.loader.request(path(1), SIGNED_IN).result).toEqual({ bytes: null, why: 'missing' })
    expect(h.started).toEqual([`${path(1)}@c1`])

    // A 404 is not a reason to stop the others.
    void h.loader.request(path(2), SIGNED_IN)
    await flush()
    expect(h.started).toContain(`${path(2)}@c1`)

    await h.loader.request(path(1), { ...SIGNED_IN, commit: 'c2' }).result
    expect(h.started).toContain(`${path(1)}@c2`)
  })

  it('does not fetch for a snapshot with no commit to pin the read to', async () => {
    const h = harness()
    expect(await h.loader.request(path(1), { ...SIGNED_IN, commit: null }).result).toEqual({ bytes: null, why: 'failed' })
    expect(h.started).toEqual([])
  })
})
