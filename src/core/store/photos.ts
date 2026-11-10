import { createStore, del as idbDel, get as idbGet, keys as idbKeys, set as idbSet } from 'idb-keyval'
import type { UseStore } from 'idb-keyval'
import type { CsvTable } from '../csv'
import { imageRefs, photoKey } from '../image'
import type { SchemaSet } from '../schema'
import { pendingPhotoPaths } from './imagePlan'
import type { Change } from './queue'

/**
 * Photo bytes on this device.
 *
 * The queue records that a square's photo cell now holds a path (`queue.ts`); the bytes that path
 * stands for are kept here, **beside the log and not in it**. The queue is one value, read whole
 * and rewritten whole on every edit, which is fine for a few kilobytes of field changes and would
 * mean rewriting megabytes of JPEG to save a typo in a note. So the log holds a pointer and this
 * holds what it points at - the same split as the CSV cell and the file in the repo.
 *
 * The store has two jobs that differ only in whether the repo has the bytes yet:
 *
 *   - **outbox**: a photo taken on this device and not yet synced. These bytes exist nowhere else.
 *   - **cache**: a photo already in the repo, kept so showing it again costs no request.
 *
 * Nothing here records which is which. It does not need to: a sync asks the repo what it has and
 * uploads what is missing, and `sweepPhotos` keeps whatever the data still points at.
 *
 * Its own IndexedDB database, so `keys()` lists photos and nothing else.
 */

let store: UseStore | undefined
/** Used when IndexedDB is not there, so a photo at least lasts the session - as the queue does. */
const memory = new Map<string, Uint8Array>()
/**
 * Keys stored since the page loaded. A photo is stored when it is picked and only pointed at when
 * its form is saved; in between, nothing the sweep can see wants it. These are spared for that.
 */
const storedThisSession = new Set<string>()

/**
 * idb-keyval reaches for `indexedDB` synchronously and throws before there is a promise to catch
 * (see `attempt` in `queue.ts`), `createStore` included, so opening the store goes through here too.
 */
async function attempt<T>(operation: (store: UseStore) => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> {
  try {
    store ??= createStore('grannydb-photos', 'photos')
    return { ok: true, value: await operation(store) }
  } catch {
    return { ok: false }
  }
}

/**
 * Keep a photo's bytes. Call this **before** queueing the edit that points at them: bytes with no
 * pointer are swept up later, a pointer with no bytes blocks the sync.
 *
 * False when they could only be kept in memory, i.e. they will not survive a reload.
 */
export async function putPhoto(path: string, bytes: Uint8Array): Promise<boolean> {
  const key = photoKey(path)
  storedThisSession.add(key)
  const result = await attempt((s) => idbSet(key, bytes, s))
  if (result.ok) return true
  memory.set(key, bytes)
  return false
}

export async function getPhoto(path: string): Promise<Uint8Array | null> {
  const key = photoKey(path)
  const result = await attempt((s) => idbGet<Uint8Array>(key, s))
  const stored = result.ok ? result.value : undefined
  return stored ?? memory.get(key) ?? null
}

/**
 * Every photo key the data on this device still points at: the read model (the snapshot with the
 * queue replayed on it) and, separately, every image value anywhere in the queue - a path a later
 * queued edit has since replaced is still what an Undo or a discarded change would bring back.
 */
export function referencedPhotoKeys(
  schemas: SchemaSet,
  data: Readonly<Record<string, CsvTable>>,
  changes: readonly Change[],
): Set<string> {
  return new Set([
    ...imageRefs(schemas, data).map((ref) => photoKey(ref.path)),
    ...pendingPhotoPaths(schemas, changes).map(photoKey),
  ])
}

/**
 * Delete every stored photo not in `keep`; returns how many went. This is the store's garbage
 * collection, and it is a *mark and sweep*: the caller marks (`referencedPhotoKeys`), this sweeps.
 *
 * It is how bytes written for a form that was then cancelled, a change that was discarded, or a
 * square that has since been deleted get cleaned up - none of those paths tidies after itself,
 * because each would have to be sure nothing else still wanted the bytes, and one sweep that asks
 * the data directly cannot get that wrong.
 *
 * The one thing the data cannot vouch for is a photo sitting in an open form, stored and not yet
 * saved. So anything stored this session is `spare`d, whatever `keep` says: the sweep collects
 * earlier sessions' leftovers, and this session's wait for the next start. (`spare` is a parameter
 * so a test can stand in for "a later session" without one.)
 */
export async function sweepPhotos(
  keep: ReadonlySet<string>,
  spare: ReadonlySet<string> = storedThisSession,
): Promise<number> {
  const wanted = (key: string) => keep.has(key) || spare.has(key)
  const result = await attempt(async (s) => {
    const stale = (await idbKeys<string>(s)).filter((key) => !wanted(key))
    await Promise.all(stale.map((key) => idbDel(key, s)))
    return stale.length
  })
  let dropped = 0
  for (const key of [...memory.keys()]) {
    if (!wanted(key) && memory.delete(key)) dropped++
  }
  return (result.ok ? result.value : 0) + dropped
}
