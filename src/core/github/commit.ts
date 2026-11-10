import { apiJson } from './client'
import { GitHubError } from './client'
import { toBase64 } from './base64'
import type { RepoConfig } from './config'

/**
 * One file in a commit: written, or removed.
 *
 * `content` takes bytes as well as text, which is how a photo travels. A delete names a path and
 * nothing else; it must exist in the base commit, because GitHub rejects a tree that removes what
 * is not there.
 */
export type FileChange = FileWrite | FileDelete

export interface FileWrite {
  path: string
  content: string | Uint8Array
}

export interface FileDelete {
  path: string
  delete: true
}

function isDelete(file: FileChange): file is FileDelete {
  return 'delete' in file
}

/**
 * How many blobs are uploaded at once. Text files never came close to mattering - a sync writes two
 * or three - but a batch of photos taken offline can be dozens, and GitHub's secondary rate limit
 * is about bursts of content-creating requests, not the hourly total. A handful in flight keeps a
 * big sync quick without looking like abuse.
 */
const UPLOAD_CONCURRENCY = 4

/** `Promise.all` over `items`, with at most `limit` running; results in input order. */
async function mapLimit<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++
      results[index] = await run(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

export interface CommitResult {
  sha: string
  /** Files written or removed. Empty when nothing differed from the base commit. */
  paths: string[]
}

/**
 * The branch moved under us between reading and writing.
 *
 * Recoverable: the caller re-reads, replays its pending operations onto the new head, and retries.
 */
export class StaleHeadError extends Error {
  constructor(
    readonly expected: string,
    readonly actual: string,
  ) {
    super(`Branch moved from ${expected.slice(0, 7)} to ${actual.slice(0, 7)} while syncing`)
    this.name = 'StaleHeadError'
  }
}

export async function getHeadSha(
  config: RepoConfig,
  token: string,
  signal?: AbortSignal,
): Promise<string> {
  const ref = await apiJson<{ object: { sha: string } }>(
    `/repos/${config.owner}/${config.repo}/git/ref/heads/${config.branch}`,
    { token, signal },
  )
  return ref.object.sha
}

/**
 * Write several files as a single commit, using the Git Data API.
 *
 * `PUT /contents/{path}` would be shorter, but it commits one file at a time. A sync that touches
 * squares.csv and yarns.csv would then land as two commits, with a window where the repo holds a
 * square referencing a yarn that does not exist yet. Building the tree by hand keeps the write
 * atomic — the repo goes from one consistent state to the next, or nowhere at all.
 *
 *   ref -> commit -> blobs -> tree -> commit -> ref
 *
 * The final ref update is a compare-and-swap: GitHub rejects a non-fast-forward with 422, which is
 * exactly the optimistic-concurrency check we want.
 *
 * A removal is a tree entry with a null sha. It rides in the same tree as the writes, so "the cell
 * was cleared" and "the file is gone" are one commit - there is no state of the repo in which a row
 * points at a photo that has been deleted, or a deleted row's photo is still there.
 */
export async function commitFiles(
  config: RepoConfig,
  token: string,
  files: readonly FileChange[],
  message: string,
  baseCommit: string,
  signal?: AbortSignal,
): Promise<CommitResult> {
  if (files.length === 0) return { sha: baseCommit, paths: [] }

  const base = `/repos/${config.owner}/${config.repo}`

  // 1. Confirm nothing moved since the snapshot these files were built from.
  const head = await getHeadSha(config, token, signal)
  if (head !== baseCommit) throw new StaleHeadError(baseCommit, head)

  // 2. The commit we are branching from, for its tree.
  const baseCommitObj = await apiJson<{ tree: { sha: string } }>(
    `${base}/git/commits/${baseCommit}`,
    { token, signal },
  )

  // 3. Upload contents as blobs. Deletes have nothing to upload.
  const blobs = await mapLimit(
    files.filter((file): file is FileWrite => !isDelete(file)),
    UPLOAD_CONCURRENCY,
    async (file) => {
      const blob = await apiJson<{ sha: string }>(`${base}/git/blobs`, {
        token,
        signal,
        method: 'POST',
        body: { content: toBase64(file.content), encoding: 'base64' },
      })
      return { path: file.path, sha: blob.sha }
    },
  )

  // 4. A new tree layered over the base tree, so untouched files carry across untouched.
  const entry = (path: string, sha: string | null) => ({ path, mode: '100644', type: 'blob', sha })
  const tree = await apiJson<{ sha: string }>(`${base}/git/trees`, {
    token,
    signal,
    method: 'POST',
    body: {
      base_tree: baseCommitObj.tree.sha,
      tree: [...blobs.map((b) => entry(b.path, b.sha)), ...files.filter(isDelete).map((f) => entry(f.path, null))],
    },
  })

  // 5. The commit object.
  const commit = await apiJson<{ sha: string }>(`${base}/git/commits`, {
    token,
    signal,
    method: 'POST',
    body: { message, tree: tree.sha, parents: [baseCommit] },
  })

  // 6. Move the branch. `force: false` keeps this a fast-forward-only compare-and-swap.
  try {
    await apiJson(`${base}/git/refs/heads/${config.branch}`, {
      token,
      signal,
      method: 'PATCH',
      body: { sha: commit.sha, force: false },
    })
  } catch (error) {
    if (error instanceof GitHubError && error.isConflict) {
      const actual = await getHeadSha(config, token, signal).catch(() => 'unknown')
      throw new StaleHeadError(baseCommit, actual)
    }
    throw error
  }

  return { sha: commit.sha, paths: files.map((f) => f.path) }
}
