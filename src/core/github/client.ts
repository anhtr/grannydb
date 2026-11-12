const API_ROOT = 'https://api.github.com'

export class GitHubError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly url: string,
    readonly body?: unknown,
  ) {
    super(message)
    this.name = 'GitHubError'
  }

  /** The token is missing, expired, or revoked. */
  get isAuth(): boolean {
    return this.status === 401
  }

  /** The token is valid but lacks the permission, or we are rate limited. */
  get isForbidden(): boolean {
    return this.status === 403
  }

  /**
   * Someone else moved the branch while we were building our commit.
   * GitHub answers a non-fast-forward ref update with 422.
   */
  get isConflict(): boolean {
    return this.status === 409 || this.status === 422
  }

  get isNotFound(): boolean {
    return this.status === 404
  }
}

/**
 * The connection failed, as opposed to GitHub answering with an error.
 *
 * `fetch` rejects with a bare `TypeError: Failed to fetch` when there is no network, which is both
 * useless to show a user and indistinguishable from a bug. Naming the case is what lets the app say
 * "you are offline" on the sync screen instead, and what keeps a genuine 404 from being read as a
 * flat tyre.
 */
export class NetworkError extends Error {
  constructor(readonly url: string, cause?: unknown) {
    super('Could not reach GitHub. You appear to be offline.')
    this.name = 'NetworkError'
    this.cause = cause
  }
}

/**
 * An aborted request is deliberate, not a connectivity problem, and must survive unrelabelled —
 * otherwise cancelling a load would report the device as offline.
 */
function asNetworkError(error: unknown, url: string): unknown {
  if (error instanceof DOMException && error.name === 'AbortError') return error
  if (error instanceof Error && error.name === 'AbortError') return error
  if (error instanceof GitHubError || error instanceof NetworkError) return error
  return new NetworkError(url, error)
}

export interface RequestOptions {
  token?: string | undefined
  method?: string
  body?: unknown
  /** Override the Accept header, e.g. to ask for a file's raw bytes. */
  accept?: string
  signal?: AbortSignal
  /** The browser HTTP cache mode for this request; see `readFromApi` for the one place it matters. */
  cache?: RequestCache
}

async function request(path: string, options: RequestOptions = {}): Promise<Response> {
  const url = path.startsWith('http') ? path : `${API_ROOT}${path}`
  const headers: Record<string, string> = {
    Accept: options.accept ?? 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  }
  if (options.token) headers.Authorization = `Bearer ${options.token}`
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'

  let response: Response
  try {
    response = await fetch(url, {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
      cache: options.cache,
    })
  } catch (error) {
    throw asNetworkError(error, url)
  }

  if (!response.ok) {
    let body: unknown
    let message = `${response.status} ${response.statusText}`
    try {
      body = await response.json()
      const m = (body as { message?: string } | null)?.message
      if (m) message = m
    } catch {
      /* non-JSON error body; the status line is all we get */
    }
    if (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0') {
      const reset = response.headers.get('x-ratelimit-reset')
      const at = reset ? new Date(Number(reset) * 1000).toLocaleTimeString() : 'shortly'
      message = `GitHub rate limit reached. Resets at ${at}.`
    }
    throw new GitHubError(message, response.status, url, body)
  }

  return response
}

export async function apiJson<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await request(path, options)
  return (await response.json()) as T
}

export async function apiText(path: string, options: RequestOptions = {}): Promise<string> {
  const response = await request(path, options)
  return await response.text()
}

/**
 * A file as bytes, for the ones that are not text. `apiText` on a JPEG would decode it as UTF-8,
 * replace every byte sequence that is not valid UTF-8, and hand back something no longer a picture.
 */
export async function apiBytes(path: string, options: RequestOptions = {}): Promise<Uint8Array> {
  const response = await request(path, options)
  return new Uint8Array(await response.arrayBuffer())
}

/** Plain fetch for same-origin or raw.githubusercontent URLs, with the same error shape. */
export async function plainText(url: string, signal?: AbortSignal): Promise<string> {
  let response: Response
  try {
    response = await fetch(url, { signal })
  } catch (error) {
    throw asNetworkError(error, url)
  }
  if (!response.ok) {
    throw new GitHubError(`${response.status} ${response.statusText}`, response.status, url)
  }
  return await response.text()
}
