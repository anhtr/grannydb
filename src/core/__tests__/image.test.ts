import { describe, expect, it } from 'vitest'
import { parseCsv } from '../csv'
import type { CsvTable } from '../csv'
import { DEFAULT_CONFIG } from '../github/config'
import {
  encodeWithinBudget,
  imageFileName,
  imagePath,
  imageRefs,
  MAX_QUALITY,
  MIN_QUALITY,
  newImageToken,
  parseImagePath,
  photoKey,
  validateImages,
  withRowId,
} from '../image'
import type { ImageRef } from '../image'
import { bulkEditableFields, searchText, validateValue } from '../schema'
import type { ResolveRef } from '../schema'
import { buildSchemaSet } from '../schema/load'
import { buildBackup } from '../store/backup'
import { describeChange } from '../store/describe'
import { pendingPhotoPaths, planImageFiles, sameImagePaths } from '../store/imagePlan'
import { commitMessage } from '../store/message'
import { getPhoto, putPhoto, referencedPhotoKeys, sweepPhotos } from '../store/photos'
import { upsertChange } from '../store/queue'
import { renumberChanges } from '../store/renumber'

const schemas = buildSchemaSet(
  { version: 1, tables: ['squares', 'yarns'] },
  {
    squares: {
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
        { key: 'photo', label: 'Photo', type: 'image' },
      ],
    },
    yarns: {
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
    },
  },
)

const A = 'data/images/squares/S001-00000000000a.jpg'
const B = 'data/images/squares/S002-00000000000b.jpg'
const C = 'data/images/squares/S001-00000000000c.jpg'

function tables(squares: string): Record<string, CsvTable> {
  return { squares: parseCsv(`id,notes,photo\n${squares}`), yarns: parseCsv('id,name\nY01,Cream\n') }
}

const ref = (path: string, rowId = 'S001'): ImageRef => ({ path, table: 'squares', rowId, field: 'photo' })
const photoField = schemas.tables.squares!.fields.find((f) => f.key === 'photo')!

describe('photo paths', () => {
  it('names a photo after its table, its row and a token', () => {
    expect(imagePath('data', 'squares', 'S012', 'a1b2c3d4e5f6')).toBe('data/images/squares/S012-a1b2c3d4e5f6.jpg')
  })

  it('makes a different twelve-hex token every time', () => {
    const tokens = new Set(Array.from({ length: 50 }, newImageToken))
    expect(tokens.size).toBe(50)
    for (const token of tokens) expect(token).toMatch(/^[0-9a-f]{12}$/)
  })

  it('reads its own names back, and declines one it did not make', () => {
    expect(parseImagePath(A)).toEqual({ dir: 'data/images/squares', rowId: 'S001', token: '00000000000a' })
    // An id with a hyphen in it: the token is the last twelve hex characters, whatever comes before.
    expect(parseImagePath('data/images/squares/my-square-00000000000a.jpg')?.rowId).toBe('my-square')
    expect(parseImagePath('data/images/squares/front.jpg')).toBeNull()
    expect(parseImagePath('data/images/squares/S001-00000000000A.jpg')).toBeNull()
  })

  it('moves a photo to another row id and keeps the token, so the stored bytes are still found', () => {
    const moved = withRowId(A, 'S007')
    expect(moved).toBe('data/images/squares/S007-00000000000a.jpg')
    expect(photoKey(moved)).toBe(photoKey(A))
    expect(withRowId('data/images/squares/front.jpg', 'S007')).toBe('data/images/squares/front.jpg')
  })

  it('files a hand-named photo under its whole path', () => {
    expect(photoKey(A)).toBe('00000000000a')
    expect(photoKey('data/images/squares/front.jpg')).toBe('data/images/squares/front.jpg')
    expect(imageFileName(A)).toBe('S001-00000000000a.jpg')
  })

  it('finds every photo the tables point at, and no blank cell', () => {
    expect(imageRefs(schemas, tables(`S001,first,${A}\nS002,second,\nS003,third, ${B} \n`))).toEqual([
      { path: A, table: 'squares', rowId: 'S001', field: 'photo' },
      { path: B, table: 'squares', rowId: 'S003', field: 'photo' },
    ])
  })
})

describe('validateValue for an image field', () => {
  it('accepts blank and a repo path to a .jpg', () => {
    expect(validateValue(photoField, '')).toBeNull()
    expect(validateValue(photoField, A)).toBeNull()
    expect(validateValue(photoField, 'data/images/squares/front.JPEG')).toBeNull()
  })

  it('refuses anything that is not a plain relative path to a JPEG', () => {
    for (const bad of [
      'data/images/squares/S001.png',
      '/data/images/squares/S001.jpg',
      'data/images/../../secret.jpg',
      'data/./images/a.jpg',
      'data\\images\\squares\\S001.jpg',
      'data/images/my square.jpg',
      'https://example.com/a.jpg',
      'data//a.jpg',
    ]) {
      expect(validateValue(photoField, bad), bad).toMatch(/repo path of a \.jpg file/)
    }
  })
})

describe('validateImages', () => {
  const check = (squares: string, files: string[]) => validateImages(schemas, tables(squares), files, 'data')

  it('passes when every cell has its file and every file its row', () => {
    expect(check(`S001,first,${A}\nS002,second,${B}\nS003,third,\n`, [A, B, 'data/squares.csv', 'README.md'])).toEqual([])
  })

  it('reports a cell whose file is not there', () => {
    expect(check(`S001,first,${A}\n`, [])).toEqual([
      { table: 'squares', rowId: 'S001', field: 'photo', message: `Photo points at ${A}, which is not in the repo` },
    ])
  })

  it('reports a file no row points at, under the table whose folder it is in', () => {
    expect(check('S001,first,\n', [A, 'data/images/stray.jpg'])).toEqual([
      { table: 'squares', rowId: '', message: expect.stringContaining(`${A} is not the photo of any row`) },
      { table: 'images', rowId: '', message: expect.stringContaining('data/images/stray.jpg is not the photo of any row') },
    ])
  })

  it('reports the second row to claim a file: one file, one row', () => {
    const issues = check(`S001,first,${A}\nS002,second,${A}\n`, [A])
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({ rowId: 'S002', field: 'photo' })
    expect(issues[0].message).toContain('squares/S001 already uses')
  })

  it('reports a path outside its own table’s folder, even if the file exists', () => {
    const elsewhere = 'data/images/yarns/Y01-00000000000a.jpg'
    const issues = check(`S001,first,${elsewhere}\n`, [elsewhere])
    expect(issues).toHaveLength(1)
    expect(issues[0].message).toContain('not under data/images/squares/')
  })

  it('looks under the configured data directory, not a fixed one', () => {
    const moved = buildSchemaSet({ tables: ['squares'] }, { squares: { ...schemas.tables.squares!, file: 'db/squares.csv' } })
    const path = 'db/images/squares/S001-00000000000a.jpg'
    const data = { squares: parseCsv(`id,notes,photo\nS001,first,${path}\n`) }
    expect(validateImages(moved, data, [path, A], 'db')).toEqual([])
  })
})

describe('planImageFiles', () => {
  it('adds what is pointed at and not in the repo', () => {
    expect(planImageFiles([], [ref(A)], new Set())).toEqual({ adds: [{ ref: ref(A), introduced: true }], deletes: [] })
  })

  it('adds nothing for a file already there', () => {
    expect(planImageFiles([], [ref(A)], new Set([A]))).toEqual({ adds: [], deletes: [] })
  })

  it('swaps the old file for the new one on a replacement', () => {
    expect(planImageFiles([ref(A)], [ref(C)], new Set([A]))).toEqual({
      adds: [{ ref: ref(C), introduced: true }],
      deletes: [A],
    })
  })

  it('does not delete a file that is already gone', () => {
    expect(planImageFiles([ref(A)], [], new Set())).toEqual({ adds: [], deletes: [] })
  })

  it('never deletes a file the tables did not point at to begin with', () => {
    expect(planImageFiles([], [], new Set([A, B])).deletes).toEqual([])
  })

  it('marks a missing file the repo already pointed at as not this replay’s doing', () => {
    expect(planImageFiles([ref(A)], [ref(A), ref(B, 'S002')], new Set()).adds).toEqual([
      { ref: ref(A), introduced: false },
      { ref: ref(B, 'S002'), introduced: true },
    ])
  })

  it('writes one file when two rows share a path', () => {
    expect(planImageFiles([], [ref(A), ref(A, 'S002')], new Set()).adds).toHaveLength(1)
  })

  it('keeps a file that moved to another row', () => {
    expect(planImageFiles([ref(A)], [ref(A, 'S002')], new Set([A]))).toEqual({ adds: [], deletes: [] })
  })
})

describe('sameImagePaths', () => {
  it('compares the paths pointed at, not the rows or their order', () => {
    expect(sameImagePaths([ref(A), ref(B, 'S002')], [ref(B, 'S009'), ref(A)])).toBe(true)
    expect(sameImagePaths([ref(A)], [ref(C)])).toBe(false)
    expect(sameImagePaths([ref(A)], [])).toBe(false)
    expect(sameImagePaths([], [])).toBe(true)
  })
})

describe('a queue that carries photos', () => {
  it('lists every path it sets, including one a later edit replaced', () => {
    const changes = [
      { ...upsertChange('squares', 'S001', { photo: A }), ts: 1 },
      { ...upsertChange('squares', 'S002', { notes: 'no photo here' }), ts: 2 },
      { ...upsertChange('squares', 'S001', { photo: '' }), ts: 3 },
      { ...upsertChange('squares', 'S001', { photo: C }), ts: 4 },
      { ...upsertChange('yarns', 'Y01', { name: A }), ts: 5 },
    ]
    expect(pendingPhotoPaths(schemas, changes)).toEqual([A, C])
  })

  it('renames a renumbered new record’s photo along with its id', () => {
    const mine = 'data/images/squares/S003-00000000000d.jpg'
    const [change] = renumberChanges(
      [upsertChange('squares', 'S003', { id: 'S003', photo: mine }, true)],
      schemas,
      [{ table: 'squares', from: 'S003', to: 'S004' }],
    )
    expect(change).toMatchObject({ rowId: 'S004', values: { id: 'S004', photo: 'data/images/squares/S004-00000000000d.jpg' } })
  })

  it('leaves alone a path that was not named for the renumbered record', () => {
    const [change] = renumberChanges(
      [upsertChange('squares', 'S003', { id: 'S003', photo: A }, true)],
      schemas,
      [{ table: 'squares', from: 'S003', to: 'S004' }],
    )
    expect(change.op !== 'set' && change.values?.photo).toBe(A)
  })

  it('reads in a commit message as the file the commit adds, or as removed', () => {
    const message = commitMessage(
      [
        { ...upsertChange('squares', 'S001', { photo: A }), ts: 1 },
        { ...upsertChange('squares', 'S002', { photo: '' }), ts: 2 },
      ],
      schemas,
    )
    expect(message).toContain('- save squares/S001 — Photo: S001-00000000000a.jpg')
    expect(message).toContain('- save squares/S002 — Photo: (removed)')
  })

  it('reads on the review screen as a photo, never as a path', () => {
    const base = { schemas, tables: tables(`S001,first,${A}\nS002,second,\n`), project: {} }
    const resolve: ResolveRef = () => undefined
    expect(describeChange(upsertChange('squares', 'S001', { photo: C }), base, resolve).lines).toEqual([
      { label: 'Photo', from: 'Photo', to: 'New photo' },
    ])
    expect(describeChange(upsertChange('squares', 'S001', { photo: '' }), base, resolve).lines).toEqual([
      { label: 'Photo', from: 'Photo', to: '' },
    ])
    expect(describeChange(upsertChange('squares', 'S002', { photo: B }), base, resolve).lines).toEqual([
      { label: 'Photo', from: '', to: 'New photo' },
    ])
  })

  it('is not offered for bulk edit, where one value would go to many rows', () => {
    expect(bulkEditableFields(schemas.tables.squares!).map((f) => f.key)).toEqual(['notes'])
  })

  it('is left out of what a search matches, since a path is not words about the row', () => {
    expect(searchText(schemas.tables.squares!, { id: 'S001', notes: 'first', photo: A }, () => undefined)).toBe('S001 first')
  })
})

describe('buildBackup with photos', () => {
  it('carries the bytes it is handed as base64, by repo path', () => {
    const changes = [upsertChange('squares', 'S001', { photo: A })]
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0x80])
    const backup = buildBackup({
      config: DEFAULT_CONFIG,
      commit: 'abc123',
      schemas,
      data: tables(`S001,first,${A}\n`),
      project: {},
      changes,
      photos: { [A]: bytes },
      exportedAt: new Date('2026-11-10T19:04:11Z'),
    })
    expect(backup.formatVersion).toBe(2)
    expect(Object.keys(backup.photos)).toEqual([A])
    expect(new Uint8Array(Buffer.from(backup.photos[A], 'base64'))).toEqual(bytes)
    expect(JSON.parse(JSON.stringify(backup))).toEqual(backup)
  })
})

/** Node has no IndexedDB, so this is the store on its in-memory fallback - the contract is the same. */
describe('the device photo store', () => {
  it('says so when it could only keep a photo in memory', async () => {
    expect(await putPhoto(A, new Uint8Array([1]))).toBe(false)
  })

  it('finds a photo again under a renumbered path, and returns null for one it never had', async () => {
    await putPhoto(A, new Uint8Array([1, 2, 3]))
    expect(await getPhoto(withRowId(A, 'S009'))).toEqual(new Uint8Array([1, 2, 3]))
    expect(await getPhoto(B)).toBeNull()
  })

  it('sweeps what neither the data nor the queue points at, and nothing else', async () => {
    await putPhoto(A, new Uint8Array([1]))
    await putPhoto(B, new Uint8Array([2]))
    await putPhoto(C, new Uint8Array([3]))
    const stray = 'data/images/squares/S005-0000000000ee.jpg'
    await putPhoto(stray, new Uint8Array([4]))

    // A is shown; C was set and then replaced by B in the queue, so an Undo could still want it.
    const keep = referencedPhotoKeys(schemas, tables(`S001,first,${A}\n`), [
      { ...upsertChange('squares', 'S002', { photo: C }), ts: 1 },
      { ...upsertChange('squares', 'S002', { photo: B }), ts: 2 },
    ])
    expect([...keep].sort()).toEqual([photoKey(A), photoKey(B), photoKey(C)].sort())

    // As a later session would see it: nothing here was stored since the page loaded.
    expect(await sweepPhotos(keep, new Set())).toBe(1)
    expect(await getPhoto(A)).not.toBeNull()
    expect(await getPhoto(B)).not.toBeNull()
    expect(await getPhoto(C)).not.toBeNull()
    expect(await getPhoto(stray)).toBeNull()
  })

  it('spares a photo stored this session, which may be sitting in a form not saved yet', async () => {
    const picked = 'data/images/squares/S006-0000000000dd.jpg'
    await putPhoto(picked, new Uint8Array([5]))

    expect(await sweepPhotos(new Set())).toBe(0)
    expect(await getPhoto(picked)).toEqual(new Uint8Array([5]))
  })
})

describe('encodeWithinBudget', () => {
  /** A stand-in for a JPEG encoder: bytes grow with the area and with the quality. */
  const fake = (calls: [number, number][] = []) => {
    const encode = async (size: number, quality: number) => {
      calls.push([size, quality])
      const bytes = Math.round(size * size * quality * 0.25)
      return { bytes, result: `${size}@${quality}` }
    }
    return { encode, calls }
  }

  it('takes the largest size at top quality when that already fits', async () => {
    const { encode, calls } = fake()
    const best = await encodeWithinBudget(encode, 1_000_000, 2048)
    expect(best).toMatchObject({ size: 1024, quality: MAX_QUALITY })
    expect(calls).toHaveLength(1)
  })

  it('gives up pixels before it gives up quality below the floor', async () => {
    // At 1024 even the lowest quality is 157 KB; 768 fits at 0.6 (88 KB) but not at 0.92 (136 KB).
    const best = await encodeWithinBudget(fake().encode, 100_000, 2048)
    expect(best.size).toBe(768)
    expect(best.bytes).toBeLessThanOrEqual(100_000)
    expect(best.quality).toBeGreaterThan(MIN_QUALITY)
    expect(best.quality).toBeLessThan(MAX_QUALITY)
    // Bisected close to the budget, not just the first thing that fitted.
    expect(best.bytes).toBeGreaterThan(97_000)
  })

  it('never enlarges, and tries the source’s own size first', async () => {
    const { encode, calls } = fake()
    const best = await encodeWithinBudget(encode, 1_000_000, 700)
    expect(best.size).toBe(700)
    expect(calls.every(([size]) => size <= 700)).toBe(true)
  })

  it('uses a source smaller than every rung as it is', async () => {
    expect((await encodeWithinBudget(fake().encode, 1_000_000, 200)).size).toBe(200)
  })

  it('hands back the smallest, lowest encoding when nothing fits, rather than nothing', async () => {
    const best = await encodeWithinBudget(fake().encode, 10, 2048)
    expect(best).toMatchObject({ size: 384, quality: MIN_QUALITY })
    expect(best.bytes).toBeGreaterThan(10)
  })
})
