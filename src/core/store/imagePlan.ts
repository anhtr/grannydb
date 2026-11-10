import { imageFields } from '../image'
import type { ImageRef } from '../image'
import type { SchemaSet } from '../schema'
import { isRowChange } from './queue'
import type { Change } from './queue'

/**
 * Which photo files a commit has to add and which it has to remove, worked out from the data rather
 * than recorded in the queue.
 *
 * The queue says "S012's photo cell is now this path". It never says "upload this file" or "delete
 * that one", and that is deliberate: those are **consequences** of the cells, and a consequence
 * computed at the last moment from the real state cannot be out of date. Replay the queue onto a
 * fresh read, look at which paths the tables pointed at before and which they point at after, look
 * at which files the repo actually has, and the file operations fall out:
 *
 *   add     a path the tables point at afterwards that the repo does not hold
 *   delete  a file the tables pointed at before and no longer do
 *
 * Replacing a photo, clearing it, deleting its square, undoing that delete, a new record being
 * renumbered, two devices replacing the same photo - all of them are just different before/after
 * sets, and none needs a rule of its own. A queued "delete file" operation would need one for each:
 * withdrawn when the delete is undone, rewritten when the row is renumbered, dropped when another
 * device already removed the file.
 *
 * Deliberately conservative on the delete side: only a file this replay un-referenced is removed. A
 * file nothing pointed at to begin with is somebody else's loose end - the data check reports it,
 * and a person decides.
 */
export interface ImagePlan {
  /** Paths to upload. `introduced` is false for a path the repo's tables already pointed at. */
  adds: { ref: ImageRef; introduced: boolean }[]
  deletes: string[]
}

export function planImageFiles(
  before: readonly ImageRef[],
  after: readonly ImageRef[],
  existing: ReadonlySet<string>,
): ImagePlan {
  const beforePaths = new Set(before.map((ref) => ref.path))
  const afterPaths = new Set<string>()

  const adds: ImagePlan['adds'] = []
  for (const ref of after) {
    // Two rows sharing a path is a data problem, but it is still only one file to write.
    if (afterPaths.has(ref.path)) continue
    afterPaths.add(ref.path)
    if (!existing.has(ref.path)) adds.push({ ref, introduced: !beforePaths.has(ref.path) })
  }

  const deletes = [...beforePaths].filter((path) => !afterPaths.has(path) && existing.has(path))
  return { adds, deletes }
}

/** Whether replaying the queue changed which photos are pointed at - if not, there is no file work. */
export function sameImagePaths(before: readonly ImageRef[], after: readonly ImageRef[]): boolean {
  const a = new Set(before.map((ref) => ref.path))
  const b = new Set(after.map((ref) => ref.path))
  return a.size === b.size && [...a].every((path) => b.has(path))
}

/**
 * Every photo path the queue sets, including one a later queued edit has since replaced. These are
 * the paths whose bytes may exist only on this device: what a backup has to carry, and what the
 * photo store must not sweep while an Undo could still bring the path back.
 */
export function pendingPhotoPaths(schemas: SchemaSet, changes: readonly Change[]): string[] {
  const paths = new Set<string>()
  for (const change of changes) {
    if (!isRowChange(change) || !change.values) continue
    const schema = schemas.tables[change.table]
    if (!schema) continue
    for (const field of imageFields(schema)) {
      const path = change.values[field.key]
      if (path) paths.add(path)
    }
  }
  return [...paths]
}
