import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LAST_SYNC_ISSUE_LIMIT, lastSyncFrom, MissingPhotoError, syncChanges } from '../store/sync'
import type { SyncResult } from '../store/sync'
import { photoKey } from '../image'
import { projectChange } from '../store/queue'
import type { RowChange } from '../store/queue'
import { readFromApi } from '../github/read'
import type { RepoConfig } from '../github'

/**
 * Exercises the real commit protocol against a fake GitHub.
 *
 * This is the design's central claim — that a conflict is recoverable by replaying onto fresh data
 * rather than clobbering it — so it is worth testing against the actual request sequence rather
 * than trusting the prose.
 */

const config: RepoConfig = { owner: 'anhtr', repo: 'grannydb', branch: 'main', dataDir: 'data' }

const SCHEMAS = {
  'data/schema/tables.json': JSON.stringify({ version: 1, tables: ['squares', 'yarns'] }),
  'data/schema/squares.json': JSON.stringify({
    table: 'squares',
    file: 'data/squares.csv',
    label: 'Squares',
    labelSingular: 'Square',
    idField: 'id',
    idPrefix: 'S',
    idPadding: 3,
    titleField: 'id',
    fields: [
      { key: 'id', label: 'ID', type: 'id' },
      { key: 'notes', label: 'Notes', type: 'textarea' },
      { key: 'position', label: 'Position', type: 'text' },
    ],
  }),
  'data/schema/yarns.json': JSON.stringify({
    table: 'yarns',
    file: 'data/yarns.csv',
    label: 'Yarns',
    labelSingular: 'Yarn',
    idField: 'id',
    idPrefix: 'Y',
    idPadding: 2,
    titleField: 'name',
    fields: [
      { key: 'id', label: 'ID', type: 'id' },
      { key: 'name', label: 'Name', type: 'text' },
    ],
  }),
}

interface FakeTree {
  files: Record<string, string>
  bytes: Record<string, Uint8Array>
  deleted: string[]
}

type FakeCommit = FakeTree & { message: string }

/** A fake GitHub holding one branch, enough to satisfy the read and commit sequence. */
class FakeGitHub {
  head = 'commit-aaa'
  files: Record<string, string> = { ...SCHEMAS }
  /** The same files as the bytes that were uploaded, for the ones text would not round-trip. */
  bytes: Record<string, Uint8Array> = {}
  /** Committed writes, in order: [{ message, files, deleted }]. */
  commits: FakeCommit[] = []
  /** Every request made, as "METHOD /path", so a test can say what was *not* asked for. */
  requests: string[] = []
  /** Makes the tree listing claim it was cut short. */
  truncated = false
  /**
   * Fires before every ref update, simulating another device landing a commit in that window.
   * Fires on each attempt; a one-shot test clears it from inside the callback.
   */
  onBeforeRefUpdate: (() => void) | null = null

  private pendingBlobs = new Map<string, Buffer>()
  private pendingTrees = new Map<string, FakeTree>()
  private pendingCommits = new Map<string, FakeCommit>()
  private counter = 0

  private id(prefix: string): string {
    this.counter += 1
    return `${prefix}-${this.counter}`
  }

  fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input))
    const path = url.pathname
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
    this.requests.push(`${method} ${path}`)

    if (method === 'GET' && path.endsWith('/git/ref/heads/main')) {
      return json({ object: { sha: this.head } })
    }

    if (method === 'GET' && path.includes('/contents/')) {
      const filePath = decodeURIComponent(path.split('/contents/')[1])
      const content = this.files[filePath]
      if (content === undefined) return json({ message: 'Not Found' }, 404)
      return new Response(content, { status: 200 })
    }

    if (method === 'GET' && path.includes('/git/trees/')) {
      return json({
        tree: [
          { path: 'data', type: 'tree' },
          ...Object.keys(this.files).map((filePath) => ({ path: filePath, type: 'blob' })),
        ],
        truncated: this.truncated,
      })
    }

    if (method === 'GET' && path.includes('/git/commits/')) {
      return json({ tree: { sha: `tree-of-${path.split('/').pop()}` } })
    }

    if (method === 'POST' && path.endsWith('/git/blobs')) {
      const sha = this.id('blob')
      this.pendingBlobs.set(sha, Buffer.from(body.content, 'base64'))
      return json({ sha })
    }

    if (method === 'POST' && path.endsWith('/git/trees')) {
      const sha = this.id('tree')
      const tree: FakeTree = { files: {}, bytes: {}, deleted: [] }
      for (const entry of body.tree) {
        if (entry.sha === null) {
          // As GitHub does: a tree cannot remove what its base does not have.
          if (!(entry.path in this.files)) return json({ message: 'GitRPC::BadObjectState' }, 422)
          tree.deleted.push(entry.path)
          continue
        }
        const blob = this.pendingBlobs.get(entry.sha) ?? Buffer.alloc(0)
        tree.files[entry.path] = blob.toString('utf8')
        tree.bytes[entry.path] = new Uint8Array(blob)
      }
      this.pendingTrees.set(sha, tree)
      return json({ sha })
    }

    if (method === 'POST' && path.endsWith('/git/commits')) {
      const sha = this.id('commit')
      const tree = this.pendingTrees.get(body.tree) ?? { files: {}, bytes: {}, deleted: [] }
      this.pendingCommits.set(sha, { message: body.message, ...tree })
      return json({ sha })
    }

    if (method === 'PATCH' && path.endsWith('/git/refs/heads/main')) {
      // The window where another device can land a commit.
      this.onBeforeRefUpdate?.()

      const commit = this.pendingCommits.get(body.sha)
      if (!commit) return json({ message: 'Unknown commit' }, 422)

      // The real compare-and-swap: our commit's parent must still be the head.
      const parentOk = this.expectedParent === this.head
      if (!parentOk) return json({ message: 'Update is not a fast forward' }, 422)

      this.commits.push(commit)
      Object.assign(this.files, commit.files)
      Object.assign(this.bytes, commit.bytes)
      for (const gone of commit.deleted) {
        delete this.files[gone]
        delete this.bytes[gone]
      }
      this.head = body.sha
      return json({ ref: 'refs/heads/main', object: { sha: body.sha } })
    }

    throw new Error(`FakeGitHub: unhandled ${method} ${path}`)
  }

  /** Parent recorded when the commit object was created; compared at ref-update time. */
  expectedParent = 'commit-aaa'

  setSquares(csv: string) {
    this.files['data/squares.csv'] = csv
  }

  setYarns(csv: string) {
    this.files['data/yarns.csv'] = csv
  }

  squares(): string {
    return this.files['data/squares.csv']
  }
}

let gh: FakeGitHub

function change(partial: Partial<RowChange> & Pick<RowChange, 'table' | 'rowId' | 'op'>): RowChange {
  return { id: `c-${Math.random()}`, ts: Date.now(), values: {}, ...partial }
}

beforeEach(() => {
  gh = new FakeGitHub()
  gh.setSquares('id,notes,position\nS001,first,\nS002,second,\n')
  gh.setYarns('id,name\nY01,Cream\n')
  // Track the parent the app claims, so the fake can enforce fast-forward-only.
  const originalFetch = gh.fetch
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    if ((init?.method ?? 'GET') === 'POST' && String(input).endsWith('/git/commits')) {
      gh.expectedParent = JSON.parse(String(init?.body)).parents[0]
    }
    return originalFetch(input, init)
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('syncChanges', () => {
  it('writes one commit containing only the changed table', async () => {
    const result = await syncChanges(config, 'tok', [
      change({ table: 'squares', rowId: 'S001', op: 'upsert', values: { notes: 'edited' } }),
    ])

    expect(result.status).toBe('committed')
    expect(gh.commits).toHaveLength(1)
    // yarns.csv was untouched, so it must not appear in the commit.
    expect(Object.keys(gh.commits[0].files)).toEqual(['data/squares.csv'])
    expect(gh.squares()).toBe('id,notes,position\nS001,edited,\nS002,second,\n')
  })

  it('writes both tables in a single commit when both changed', async () => {
    const result = await syncChanges(config, 'tok', [
      change({ table: 'squares', rowId: 'S003', op: 'upsert', values: { notes: 'new' }, ts: 1 }),
      change({ table: 'yarns', rowId: 'Y02', op: 'upsert', values: { name: 'Sage' }, ts: 2 }),
    ])

    expect(result.status).toBe('committed')
    expect(gh.commits).toHaveLength(1)
    expect(Object.keys(gh.commits[0].files).sort()).toEqual(['data/squares.csv', 'data/yarns.csv'])
  })

  it('does nothing when the edit matches what is already there', async () => {
    const result = await syncChanges(config, 'tok', [
      change({ table: 'squares', rowId: 'S001', op: 'upsert', values: { notes: 'first' } }),
    ])

    expect(result.status).toBe('nothing-to-do')
    expect(gh.commits).toHaveLength(0)
  })

  it('preserves a column the app has never heard of', async () => {
    gh.setSquares('id,notes,position,hook_size\nS001,first,,4.0mm\nS002,second,,3.5mm\n')

    await syncChanges(config, 'tok', [
      change({ table: 'squares', rowId: 'S001', op: 'upsert', values: { notes: 'edited' } }),
    ])

    expect(gh.squares()).toBe(
      'id,notes,position,hook_size\nS001,edited,,4.0mm\nS002,second,,3.5mm\n',
    )
  })

  /**
   * The scenario the whole operation-log design exists for.
   */
  it('replays onto newer data when the branch moves mid-sync', async () => {
    // Between our read and our ref update, a laptop commits an edit to a different square.
    gh.onBeforeRefUpdate = () => {
      gh.setSquares('id,notes,position\nS001,first,\nS002,edited on laptop,\nS003,from laptop,\n')
      gh.head = 'commit-bbb'
    }

    const result = await syncChanges(config, 'tok', [
      change({ table: 'squares', rowId: 'S001', op: 'upsert', values: { notes: 'from phone' } }),
    ])

    expect(result.status).toBe('committed')
    expect(result.attempts).toBe(2) // first attempt rejected, second replayed onto the new head

    // Both survive: ours applied, theirs untouched.
    expect(gh.squares()).toBe(
      'id,notes,position\nS001,from phone,\nS002,edited on laptop,\nS003,from laptop,\n',
    )
  })

  it('merges field-level edits to the same row from two devices', async () => {
    // The laptop sets `position` on the very square we are editing the notes of.
    gh.onBeforeRefUpdate = () => {
      gh.setSquares('id,notes,position\nS001,first,r1c1\nS002,second,\n')
      gh.head = 'commit-bbb'
    }

    await syncChanges(config, 'tok', [
      change({ table: 'squares', rowId: 'S001', op: 'upsert', values: { notes: 'from phone' } }),
    ])

    // Our notes edit applied; their position survived, because the operation only carried `notes`.
    expect(gh.squares()).toBe('id,notes,position\nS001,from phone,r1c1\nS002,second,\n')
  })

  it('gives up after repeated conflicts rather than looping forever', async () => {
    // A branch that moves before every single ref update, so no attempt can ever land.
    let n = 0
    gh.onBeforeRefUpdate = () => {
      n += 1
      gh.head = `commit-moved-${n}`
    }

    await expect(
      syncChanges(config, 'tok', [
        change({ table: 'squares', rowId: 'S001', op: 'upsert', values: { notes: 'x' } }),
      ]),
    ).rejects.toThrow(/moved|fast forward/i)

    expect(gh.commits).toHaveLength(0)
  })

  it('applies a delete', async () => {
    await syncChanges(config, 'tok', [change({ table: 'squares', rowId: 'S002', op: 'delete' })])
    expect(gh.squares()).toBe('id,notes,position\nS001,first,\n')
  })

  it('reports nothing to do for an empty queue without touching the network', async () => {
    const result = await syncChanges(config, 'tok', [])
    expect(result.status).toBe('nothing-to-do')
    expect(gh.commits).toHaveLength(0)
  })

  it('reports validation issues alongside a successful commit', async () => {
    const result = await syncChanges(config, 'tok', [
      change({ table: 'squares', rowId: 'S001', op: 'upsert', values: { notes: 'ok' }, ts: 1 }),
      // A second row with the same id: committed, but flagged.
      change({ table: 'squares', rowId: '', op: 'upsert', values: { notes: 'no id' }, ts: 2 }),
    ])

    expect(result.status).toBe('committed')
    expect(result.issues.some((i) => i.message === 'row has no id')).toBe(true)
  })
})

describe('what is remembered of a sync', () => {
  const result: SyncResult = {
    status: 'committed',
    sha: 'commit-bbb',
    paths: ['data/squares.csv'],
    changeCount: 2,
    attempts: 1,
    issues: [],
    renumbered: [],
  }

  it('leaves out the optional parts when there is nothing to say', () => {
    expect(lastSyncFrom(result, 5)).toEqual({ at: 5, sha: 'commit-bbb', paths: ['data/squares.csv'], changeCount: 2 })
  })

  it('keeps the warnings, so an automatic push does not swallow them', () => {
    const issues = [{ table: 'squares', rowId: 'S001', field: 'design_id', message: 'no designs with id D99' }]
    const last = lastSyncFrom({ ...result, issues }, 5)
    expect(last.issues).toEqual(issues)
    expect(last.issueCount).toBe(1)
  })

  it('keeps only the first few of a long list, with the true count', () => {
    const issues = Array.from({ length: LAST_SYNC_ISSUE_LIMIT + 7 }, (_, i) => ({
      table: 'squares',
      rowId: `S${i}`,
      message: 'bad',
    }))
    const last = lastSyncFrom({ ...result, issues }, 5)
    expect(last.issues).toHaveLength(LAST_SYNC_ISSUE_LIMIT)
    expect(last.issues?.[0].rowId).toBe('S0')
    expect(last.issueCount).toBe(LAST_SYNC_ISSUE_LIMIT + 7)
  })
})

describe('syncChanges with a new record whose id is already taken', () => {
  it('renumbers it to the next free id instead of writing over the existing row', async () => {
    // Another device (or a stale read on this one) already pushed S003.
    gh.setSquares('id,notes,position\nS001,first,\nS002,second,\nS003,from laptop,\n')

    const result = await syncChanges(config, 'tok', [
      change({ table: 'squares', rowId: 'S003', op: 'upsert', create: true, values: { id: 'S003', notes: 'from phone' } }),
    ])

    expect(result.renumbered).toEqual([{ table: 'squares', from: 'S003', to: 'S004' }])
    expect(gh.squares()).toBe('id,notes,position\nS001,first,\nS002,second,\nS003,from laptop,\nS004,from phone,\n')
    expect(gh.commits[0].message).toContain('squares/S004')
  })

  it('checks again after the branch moves, against the newer data', async () => {
    gh.onBeforeRefUpdate = () => {
      gh.setSquares('id,notes,position\nS001,first,\nS002,second,\nS003,from laptop,\n')
      gh.head = 'commit-bbb'
      gh.onBeforeRefUpdate = null
    }

    const result = await syncChanges(config, 'tok', [
      change({ table: 'squares', rowId: 'S003', op: 'upsert', create: true, values: { id: 'S003', notes: 'from phone' } }),
    ])

    expect(result.attempts).toBe(2)
    expect(result.renumbered).toEqual([{ table: 'squares', from: 'S003', to: 'S004' }])
    expect(gh.squares()).toContain('S003,from laptop,')
    expect(gh.squares()).toContain('S004,from phone,')
  })

  it('commits nothing when the record is its own, already pushed by a sync that never trimmed the queue', async () => {
    gh.setSquares('id,notes,position\nS001,first,\nS002,second,\nS003,from phone,\n')

    const result = await syncChanges(config, 'tok', [
      change({ table: 'squares', rowId: 'S003', op: 'upsert', create: true, values: { id: 'S003', notes: 'from phone' } }),
    ])

    expect(result.status).toBe('nothing-to-do')
    expect(result.renumbered).toEqual([])
  })

  it('still lands an edit without the flag on the row that holds the id', async () => {
    const result = await syncChanges(config, 'tok', [
      change({ table: 'squares', rowId: 'S002', op: 'upsert', values: { notes: 'edited' } }),
    ])

    expect(result.renumbered).toEqual([])
    expect(gh.squares()).toBe('id,notes,position\nS001,first,\nS002,edited,\n')
  })
})

describe('syncChanges with project.json', () => {
  it('creates project.json on the first edit when the branch has none', async () => {
    const result = await syncChanges(config, 'tok', [projectChange({ start_date: '2026-07-03', target_squares: 400 })])

    expect(result.status).toBe('committed')
    expect(Object.keys(gh.commits[0].files)).toEqual(['data/project.json'])
    expect(gh.files['data/project.json']).toBe('{\n  "start_date": "2026-07-03",\n  "target_squares": 400\n}\n')
    expect(gh.commits[0].message).toContain('project')
  })

  it('keeps keys it did not touch, including ones the app has never heard of', async () => {
    gh.files['data/project.json'] = JSON.stringify({ blanket_name: 'Garden', start_date: '2026-01-01', target_squares: 400 })

    await syncChanges(config, 'tok', [projectChange({ target_squares: 420 })])

    expect(JSON.parse(gh.files['data/project.json'])).toEqual({
      blanket_name: 'Garden',
      start_date: '2026-01-01',
      target_squares: 420,
    })
  })

  it('replays a key edit onto a project.json another device changed mid-sync', async () => {
    gh.files['data/project.json'] = JSON.stringify({ start_date: '2026-01-01', target_squares: 400 })
    gh.onBeforeRefUpdate = () => {
      gh.files['data/project.json'] = JSON.stringify({ start_date: '2026-01-01', target_squares: 500 })
      gh.head = 'commit-from-laptop'
      gh.onBeforeRefUpdate = null
    }

    const result = await syncChanges(config, 'tok', [projectChange({ start_date: '2026-07-03' })])

    expect(result.attempts).toBe(2)
    // The laptop's target survives; only the key this device changed is rewritten.
    expect(JSON.parse(gh.files['data/project.json'])).toEqual({ start_date: '2026-07-03', target_squares: 500 })
  })
})

/**
 * A photo is a cell and a file. The queue only ever holds the cell; these check that the file half
 * - what to upload, what to remove - comes out right when it is worked out at replay time.
 */
describe('syncChanges with photos', () => {
  const OLD = 'data/images/squares/S001-000000000001.jpg'
  const NEW = 'data/images/squares/S001-000000000002.jpg'
  const HEADER = 'id,notes,position,photo'

  // How a JPEG starts, and none of it survives being handled as text on the way.
  const jpeg = (n: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, n, 0x80, 0xfe])

  /** The device's photo store: keyed by token, as the real one is. */
  let device: Map<string, Uint8Array>
  const photos = async (path: string) => device.get(photoKey(path)) ?? null
  const keep = (path: string, bytes: Uint8Array) => device.set(photoKey(path), bytes)

  const setPhoto = (rowId: string, photo: string, extra: Partial<RowChange> = {}) =>
    change({ table: 'squares', rowId, op: 'upsert', values: { photo }, ...extra })
  const listedTheTree = () => gh.requests.some((r) => r.startsWith('GET') && r.includes('/git/trees/'))

  beforeEach(() => {
    device = new Map()
    const squares = JSON.parse(SCHEMAS['data/schema/squares.json'])
    squares.fields.push({ key: 'photo', label: 'Photo', type: 'image' })
    gh.files['data/schema/squares.json'] = JSON.stringify(squares)
    gh.setSquares(`${HEADER}\nS001,first,,\nS002,second,,\n`)
  })

  /** The repo as an earlier sync left it: S001 with a photo. */
  function withPhotoInRepo(path = OLD) {
    gh.files[path] = 'already there'
    gh.setSquares(`${HEADER}\nS001,first,,${path}\nS002,second,,\n`)
  }

  it('commits the photo and the cell that points at it together', async () => {
    keep(NEW, jpeg(1))

    const result = await syncChanges(config, 'tok', [setPhoto('S001', NEW)], { photos })

    expect(result.status).toBe('committed')
    expect(gh.commits).toHaveLength(1)
    expect(Object.keys(gh.commits[0].files).sort()).toEqual([NEW, 'data/squares.csv'])
    expect(gh.bytes[NEW]).toEqual(jpeg(1))
    expect(gh.squares()).toBe(`${HEADER}\nS001,first,,${NEW}\nS002,second,,\n`)
    expect(result.paths.sort()).toEqual([NEW, 'data/squares.csv'])
    expect(result.issues).toEqual([])
  })

  it('removes the old file in the commit that adds its replacement', async () => {
    withPhotoInRepo()
    keep(NEW, jpeg(2))

    await syncChanges(config, 'tok', [setPhoto('S001', NEW)], { photos })

    expect(gh.commits).toHaveLength(1)
    expect(gh.commits[0].deleted).toEqual([OLD])
    expect(gh.files[OLD]).toBeUndefined()
    expect(gh.bytes[NEW]).toEqual(jpeg(2))
  })

  it('removes the file when the cell is cleared', async () => {
    withPhotoInRepo()

    const result = await syncChanges(config, 'tok', [setPhoto('S001', '')], { photos })

    expect(gh.commits[0].deleted).toEqual([OLD])
    expect(Object.keys(gh.commits[0].files)).toEqual(['data/squares.csv'])
    expect(result.issues).toEqual([])
  })

  it('removes the photo of a deleted record', async () => {
    withPhotoInRepo()

    await syncChanges(config, 'tok', [change({ table: 'squares', rowId: 'S001', op: 'delete' })], { photos })

    expect(gh.commits[0].deleted).toEqual([OLD])
    expect(gh.squares()).toBe(`${HEADER}\nS002,second,,\n`)
  })

  it('refuses to commit a cell whose photo this device no longer has', async () => {
    const pending = syncChanges(config, 'tok', [setPhoto('S001', NEW)], { photos })

    await expect(pending).rejects.toBeInstanceOf(MissingPhotoError)
    await expect(pending).rejects.toThrow(/square S001/)
    // Stopped before anything was written, not part-way through.
    expect(gh.requests.filter((r) => r.startsWith('POST'))).toEqual([])
    expect(gh.commits).toHaveLength(0)
  })

  it('needs no bytes, and makes no commit, for a photo taken and removed again before syncing', async () => {
    const result = await syncChanges(
      config,
      'tok',
      [setPhoto('S001', NEW, { ts: 1 }), setPhoto('S001', '', { ts: 2 })],
      { photos },
    )

    expect(result.status).toBe('nothing-to-do')
    expect(listedTheTree()).toBe(false)
  })

  it('renames the photo of a new record that had to take another id', async () => {
    gh.setSquares(`${HEADER}\nS001,first,,\nS002,second,,\nS003,from laptop,,\n`)
    const mine = 'data/images/squares/S003-00000000000a.jpg'
    const renamed = 'data/images/squares/S004-00000000000a.jpg'
    keep(mine, jpeg(3))

    const result = await syncChanges(
      config,
      'tok',
      [change({ table: 'squares', rowId: 'S003', op: 'upsert', create: true, values: { id: 'S003', photo: mine } })],
      { photos },
    )

    expect(result.renumbered).toEqual([{ table: 'squares', from: 'S003', to: 'S004' }])
    expect(gh.squares()).toContain(`S004,,,${renamed}`)
    // The bytes were found under the old name's token; nothing on the device had to move.
    expect(gh.bytes[renamed]).toEqual(jpeg(3))
    expect(gh.files[mine]).toBeUndefined()
    expect(result.issues).toEqual([])
  })

  it('names a renumbered record by the id this device knows it as when its photo is missing', async () => {
    gh.setSquares(`${HEADER}\nS001,first,,\nS002,second,,\nS003,from laptop,,\n`)
    const mine = 'data/images/squares/S003-00000000000a.jpg'

    const pending = syncChanges(
      config,
      'tok',
      [change({ table: 'squares', rowId: 'S003', op: 'upsert', create: true, values: { id: 'S003', photo: mine } })],
      { photos },
    )

    await expect(pending).rejects.toThrow(/square S003/)
  })

  it('uploads the photo again on the retry when the branch moves mid-sync', async () => {
    keep(NEW, jpeg(4))
    gh.onBeforeRefUpdate = () => {
      gh.setSquares(`${HEADER}\nS001,first,,\nS002,from laptop,,\n`)
      gh.head = 'commit-from-laptop'
      gh.onBeforeRefUpdate = null
    }

    const result = await syncChanges(config, 'tok', [setPhoto('S001', NEW)], { photos })

    expect(result.attempts).toBe(2)
    expect(gh.commits).toHaveLength(1)
    expect(gh.bytes[NEW]).toEqual(jpeg(4))
    expect(gh.squares()).toBe(`${HEADER}\nS001,first,,${NEW}\nS002,from laptop,,\n`)
  })

  /**
   * Two devices replace the same photo. Nobody queued "delete OLD": each worked out what to remove
   * from the repo it found, so the second to arrive removes the first one's file, not a file that
   * is no longer there.
   */
  it('removes the other device’s replacement, not the original, when both replaced one photo', async () => {
    withPhotoInRepo()
    const theirs = 'data/images/squares/S001-0000000000ff.jpg'
    keep(NEW, jpeg(5))
    gh.onBeforeRefUpdate = () => {
      delete gh.files[OLD]
      gh.files[theirs] = 'from laptop'
      gh.setSquares(`${HEADER}\nS001,first,,${theirs}\nS002,second,,\n`)
      gh.head = 'commit-from-laptop'
      gh.onBeforeRefUpdate = null
    }

    const result = await syncChanges(config, 'tok', [setPhoto('S001', NEW)], { photos })

    expect(result.attempts).toBe(2)
    expect(gh.commits[0].deleted).toEqual([theirs])
    expect(Object.keys(gh.files).filter((path) => path.startsWith('data/images/'))).toEqual([NEW])
    expect(result.issues).toEqual([])
  })

  it('commits nothing when its photo is already there, pushed by a sync that never trimmed the queue', async () => {
    withPhotoInRepo(NEW)

    // No bytes on the device either: a replay that changes nothing must not need them.
    const result = await syncChanges(config, 'tok', [setPhoto('S001', NEW)], { photos })

    expect(result.status).toBe('nothing-to-do')
    expect(listedTheTree()).toBe(false)
  })

  it('does not list the repo for an edit that leaves the photos as they were', async () => {
    withPhotoInRepo()

    const result = await syncChanges(
      config,
      'tok',
      [change({ table: 'squares', rowId: 'S001', op: 'upsert', values: { notes: 'edited' } })],
      { photos },
    )

    expect(result.status).toBe('committed')
    expect(listedTheTree()).toBe(false)
  })

  it('reports, but does not block on, a pointer that was already broken in the repo', async () => {
    const broken = 'data/images/squares/S002-00000000000b.jpg'
    gh.setSquares(`${HEADER}\nS001,first,,\nS002,second,,${broken}\n`)
    keep(NEW, jpeg(6))

    const result = await syncChanges(config, 'tok', [setPhoto('S001', NEW)], { photos })

    expect(result.status).toBe('committed')
    expect(result.issues).toEqual([
      { table: 'squares', rowId: 'S002', field: 'photo', message: expect.stringContaining('not in the repo') },
    ])
  })

  it('leaves a file no row pointed at alone, and says so', async () => {
    const stray = 'data/images/squares/S009-00000000000c.jpg'
    gh.files[stray] = 'left behind'
    keep(NEW, jpeg(7))

    const result = await syncChanges(config, 'tok', [setPhoto('S001', NEW)], { photos })

    expect(gh.commits[0].deleted).toEqual([])
    expect(gh.files[stray]).toBe('left behind')
    expect(result.issues).toEqual([
      { table: 'squares', rowId: '', message: expect.stringContaining('not the photo of any row') },
    ])
  })

  it('stops rather than act on a file list GitHub cut short', async () => {
    keep(NEW, jpeg(8))
    gh.truncated = true

    await expect(syncChanges(config, 'tok', [setPhoto('S001', NEW)], { photos })).rejects.toThrow(/too many files/)
    expect(gh.commits).toHaveLength(0)
  })
})

describe('readFromApi and the branch head', () => {
  /** Every request's path and cache mode, in order. */
  function recordRequests(): { path: string; cache: RequestCache | undefined }[] {
    const seen: { path: string; cache: RequestCache | undefined }[] = []
    const inner = globalThis.fetch
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({ path: new URL(String(input)).pathname, cache: init?.cache })
      return inner(input, init)
    })
    return seen
  }

  it('revalidates the head instead of trusting the browser cache', async () => {
    // GitHub sends the head with max-age=60; a cached answer straight after a sync is the commit
    // from before the push, which draws old data and hands out an id the push already took.
    const seen = recordRequests()

    const snapshot = await readFromApi(config, 'tok')

    const head = seen.find((r) => r.path.endsWith('/git/ref/heads/main'))
    expect(head?.cache).toBe('no-cache')
    expect(snapshot.commit).toBe('commit-aaa')
  })

  it('reads a known commit without asking for the head at all', async () => {
    const seen = recordRequests()

    const snapshot = await readFromApi(config, 'tok', undefined, 'commit-just-pushed')

    expect(seen.some((r) => r.path.endsWith('/git/ref/heads/main'))).toBe(false)
    expect(snapshot.commit).toBe('commit-just-pushed')
  })
})
