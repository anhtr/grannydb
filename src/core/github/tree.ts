import { apiJson } from './client'
import type { RepoConfig } from './config'

interface TreeResponse {
  tree: { path: string; type: string }[]
  truncated: boolean
}

/**
 * Every file path in the repo at one commit, in a single request.
 *
 * The contents API can list a folder too, but stops at 1,000 entries and says nothing when it does.
 * The Git tree, asked for recursively, returns the whole repo up to 100,000 entries and sets
 * `truncated` if it had to stop - and a partial list is worse than none here, because the sync
 * reads "not in the list" as "not in the repo" and would upload or skip files on that basis. So a
 * truncated answer is an error.
 *
 * Pinned to a commit like every other read, so the list describes exactly the tree a commit built
 * on that sha will inherit.
 */
export async function listFiles(
  config: RepoConfig,
  token: string,
  commit: string,
  signal?: AbortSignal,
): Promise<Set<string>> {
  const response = await apiJson<TreeResponse>(
    `/repos/${config.owner}/${config.repo}/git/trees/${commit}?recursive=1`,
    { token, signal },
  )
  if (response.truncated) {
    throw new Error('The repo has too many files to list in one request, so photos cannot be synced safely.')
  }
  return new Set(response.tree.filter((entry) => entry.type === 'blob').map((entry) => entry.path))
}
