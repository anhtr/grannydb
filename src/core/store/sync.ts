import { ensureColumns, serializeCsv } from '../csv'
import type { CsvTable } from '../csv'
import { schemaColumns, validateDataset } from '../schema'
import type { Issue, SchemaSet } from '../schema'
import { commitFiles, listFiles, readFromApi, StaleHeadError } from '../github'
import type { FileChange, RepoConfig, Snapshot } from '../github'
import { imageRefs, validateImages } from '../image'
import type { ImageRef } from '../image'
import { projectPath, serializeProject, validateProject } from '../project'
import { planImageFiles, sameImagePaths } from './imagePlan'
import { applyChanges, applyProjectChanges } from './merge'
import { commitMessage } from './message'
import type { Change } from './queue'
import { resolveIdClashes } from './renumber'
import type { Renumbering } from './renumber'

export interface SyncResult {
  status: 'committed' | 'nothing-to-do'
  /** Sha of the new commit, or of the unchanged head. */
  sha: string
  paths: string[]
  changeCount: number
  attempts: number
  /** Validation problems in the merged data. Non-blocking; surfaced for review. */
  issues: Issue[]
  /** New records that took a different id because the repo already held theirs. */
  renumbered: Renumbering[]
}

export interface LastSync {
  at: number
  sha: string
  paths: string[]
  changeCount: number
  /** Kept with the last sync, not just shown once, so an automatic push's renumbering is not missed. */
  renumbered?: Renumbering[]
  /**
   * Validation warnings from the merged data, for the same reason: most pushes are automatic now,
   * and a warning that only the manual Sync button could show was a warning nobody saw. Only the
   * first `LAST_SYNC_ISSUE_LIMIT` are kept; `issueCount` is the real total.
   */
  issues?: Issue[]
  issueCount?: number
}

/**
 * How many warnings ride along in `LastSync`. It lives in `localStorage`, which is small and shared
 * with the token, and a list longer than this is a job for `npm run validate-data`, not a phone.
 */
export const LAST_SYNC_ISSUE_LIMIT = 20

/** What is remembered of a finished sync. Optional parts are left out, not stored empty. */
export function lastSyncFrom(result: SyncResult, at: number): LastSync {
  return {
    at,
    sha: result.sha,
    paths: result.paths,
    changeCount: result.changeCount,
    ...(result.renumbered.length > 0 ? { renumbered: result.renumbered } : {}),
    ...(result.issues.length > 0
      ? { issues: result.issues.slice(0, LAST_SYNC_ISSUE_LIMIT), issueCount: result.issues.length }
      : {}),
  }
}

const LAST_SYNC_KEY = 'grannydb.last-sync'

export function loadLastSync(): LastSync | null {
  try {
    const raw = localStorage.getItem(LAST_SYNC_KEY)
    return raw ? (JSON.parse(raw) as LastSync) : null
  } catch {
    return null
  }
}

export function saveLastSync(value: LastSync): void {
  localStorage.setItem(LAST_SYNC_KEY, JSON.stringify(value))
}

/**
 * Serialise a table for writing, aligning its columns with the schema first.
 *
 * `ensureColumns` appends schema fields the file does not have yet, which is how a newly added
 * schema field gets a column. It never reorders or drops what is already there, so a column added
 * by hand in a spreadsheet survives.
 */
export function toFile(table: CsvTable, schemas: SchemaSet, name: string): { path: string; text: string } | null {
  const schema = schemas.tables[name]
  if (!schema) return null
  const aligned = ensureColumns(table, schemaColumns(schema))
  return { path: schema.file, text: serializeCsv(aligned, { sortBy: schema.idField }) }
}

/**
 * A queued edit points a row at a photo whose bytes this device no longer has - cleared site data,
 * a browser that evicted storage, a backup restored without them.
 *
 * Not retried and not skipped. Committing the cell without the file would publish a broken pointer
 * that every other device then reads; dropping the edit would lose it silently. So the sync stops,
 * with the whole queue intact, and says which record to fix.
 */
export class MissingPhotoError extends Error {
  readonly table: string
  /** The id as this device knows the record - before any renumbering this sync would have done. */
  readonly rowId: string

  constructor(ref: ImageRef, rowId: string, schemas: SchemaSet) {
    const noun = (schemas.tables[ref.table]?.labelSingular ?? ref.table).toLowerCase()
    super(
      `The photo for ${noun} ${rowId} is not on this device any more, so it cannot be uploaded. ` +
        `Open ${rowId} and take the photo again or remove it, then sync.`,
    )
    this.name = 'MissingPhotoError'
    this.table = ref.table
    this.rowId = rowId
  }
}

/** The id a record had in the queue, for a message about a row the sync has just renumbered. */
function originalId(ref: ImageRef, renumbered: readonly Renumbering[]): string {
  return renumbered.find((r) => r.table === ref.table && r.to === ref.rowId)?.from ?? ref.rowId
}

/**
 * Push the pending queue as a single commit.
 *
 * The loop is the interesting part. Each attempt:
 *   1. reads the repo *fresh*, pinned to a commit sha
 *   2. replays the queue onto that data
 *   3. works out which photo files the replayed data needs added and removed
 *   4. writes the result, refusing to move the branch if it shifted meanwhile
 *
 * So a conflict is not an error state needing a merge UI — it is just a retry against newer data.
 * Edits made on a laptop, or by hand in the GitHub web editor, are picked up and preserved rather
 * than clobbered, because we never send back a file we read before those edits existed.
 */
export async function syncChanges(
  config: RepoConfig,
  token: string,
  changes: readonly Change[],
  options: {
    maxAttempts?: number
    signal?: AbortSignal
    /**
     * The bytes this device holds for a photo path, or null. Passed in rather than imported so the
     * sync stays a function of its arguments: the tests hand it a map, the app hands it
     * `getPhoto`.
     */
    photos?: (path: string) => Promise<Uint8Array | null>
  } = {},
): Promise<SyncResult> {
  if (changes.length === 0) {
    return { status: 'nothing-to-do', sha: '', paths: [], changeCount: 0, attempts: 0, issues: [], renumbered: [] }
  }

  const maxAttempts = options.maxAttempts ?? 3
  let lastError: unknown

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let snapshot: Snapshot
    try {
      snapshot = await readFromApi(config, token, options.signal)
    } catch (error) {
      lastError = error
      break
    }
    if (!snapshot.commit) throw new Error('Cannot sync: the read did not report a commit sha.')

    // Against this attempt's fresh read, so a retry after the branch moved checks the newer data.
    const resolved = resolveIdClashes(snapshot.tables, snapshot.schemas, changes)
    const renumbered = resolved.renumbered
    const merged = applyChanges(snapshot.tables, snapshot.schemas, resolved.changes)

    // Only write tables whose serialised form actually differs. This keeps a no-op edit from
    // producing an empty commit, and stops untouched tables from being reformatted.
    const files: FileChange[] = []
    for (const name of snapshot.schemas.order) {
      const before = snapshot.tables[name]
      const after = merged[name]
      if (!before || !after) continue
      const beforeFile = toFile(before, snapshot.schemas, name)
      const afterFile = toFile(after, snapshot.schemas, name)
      if (!beforeFile || !afterFile) continue
      if (beforeFile.text !== afterFile.text) {
        files.push({ path: afterFile.path, content: afterFile.text })
      }
    }

    // The project document goes through the same replay-then-compare as the tables. A branch with
    // no `project.json` reads as `{}`, which serialises differently from any edit, so the first
    // edit creates the file.
    const project = applyProjectChanges(snapshot.project, changes)
    const projectBefore = serializeProject(snapshot.project)
    const projectAfter = serializeProject(project)
    if (projectAfter !== projectBefore) {
      files.push({ path: projectPath(config.dataDir), content: projectAfter })
    }

    const issues = [...validateDataset(snapshot.schemas, merged), ...validateProject(project)]

    // Photos. The queue only ever changed a cell; which files that means writing and removing is
    // worked out here, against this attempt's read - see `planImageFiles`. Skipped, along with its
    // one extra request, whenever the replay left the set of photos pointed at as it was.
    const imagesBefore = imageRefs(snapshot.schemas, snapshot.tables)
    const imagesAfter = imageRefs(snapshot.schemas, merged)
    if (!sameImagePaths(imagesBefore, imagesAfter)) {
      const existing = await listFiles(config, token, snapshot.commit, options.signal)
      const plan = planImageFiles(imagesBefore, imagesAfter, existing)
      const present = new Set(existing)
      for (const { ref, introduced } of plan.adds) {
        const bytes = (await options.photos?.(ref.path)) ?? null
        if (bytes) {
          files.push({ path: ref.path, content: bytes })
          present.add(ref.path)
        } else if (introduced) {
          // The cell would be committed pointing at nothing. Stop before anything is written: the
          // row and its photo go up together or not at all.
          throw new MissingPhotoError(ref, originalId(ref, renumbered), snapshot.schemas)
        }
        // Not introduced: the repo already pointed at a file it does not have. Not ours to block
        // on; `validateImages` reports it below.
      }
      for (const path of plan.deletes) {
        files.push({ path, delete: true })
        present.delete(path)
      }
      issues.push(...validateImages(snapshot.schemas, merged, present, config.dataDir))
    }

    if (files.length === 0) {
      return {
        status: 'nothing-to-do',
        sha: snapshot.commit,
        paths: [],
        changeCount: changes.length,
        attempts: attempt,
        issues,
        renumbered,
      }
    }

    try {
      const result = await commitFiles(
        config,
        token,
        files,
        commitMessage(resolved.changes, snapshot.schemas),
        snapshot.commit,
        options.signal,
      )
      return {
        status: 'committed',
        sha: result.sha,
        paths: result.paths,
        changeCount: changes.length,
        attempts: attempt,
        issues,
        renumbered,
      }
    } catch (error) {
      lastError = error
      // Someone moved the branch. Loop round, re-read, replay onto the newer data. Photos already
      // uploaded are uploaded again: a blob is addressed by its content, so the second upload is
      // the same object, and remembering shas across attempts would save little and add a way to
      // build a tree on a blob that is no longer there.
      if (error instanceof StaleHeadError) continue
      throw error
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Sync failed after repeated attempts.')
}
