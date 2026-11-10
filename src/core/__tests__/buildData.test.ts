import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildBundle } from '../../../scripts/build-data'
import { IMAGE_MAX_BYTES } from '../image'

/**
 * The photo half of the CI data check, against a small repo built on disk - the check is about
 * files that exist, which is the one thing an in-memory fixture cannot stand in for.
 */

const PHOTO = 'data/images/squares/S001-00000000000a.jpg'

let root: string

function write(path: string, content: string | Uint8Array) {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), content)
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'grannydb-photos-'))
  write('data/schema/tables.json', JSON.stringify({ version: 1, tables: ['squares'] }))
  write(
    'data/schema/squares.json',
    JSON.stringify({
      table: 'squares',
      file: 'data/squares.csv',
      label: 'Squares',
      idField: 'id',
      fields: [
        { key: 'id', label: 'ID', type: 'id' },
        { key: 'photo', label: 'Photo', type: 'image' },
      ],
    }),
  )
  write('data/squares.csv', `id,photo\nS001,${PHOTO}\nS002,\n`)
  write(PHOTO, new Uint8Array(2_000))
  // The build prints each problem as it finds it; the assertions below are on what it returns.
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

const messages = () => buildBundle('data', root).issues.map((issue) => issue.message)

describe('the data check and photos', () => {
  it('passes a repo whose photos and rows match one to one', () => {
    expect(messages()).toEqual([])
  })

  it('passes a repo with no images folder at all', () => {
    rmSync(join(root, 'data/images'), { recursive: true })
    write('data/squares.csv', 'id,photo\nS001,\n')
    expect(messages()).toEqual([])
  })

  it('fails on a row whose photo is not on disk', () => {
    write('data/squares.csv', `id,photo\nS001,${PHOTO}\nS002,data/images/squares/S002-00000000000b.jpg\n`)
    expect(messages()).toEqual([expect.stringContaining('S002-00000000000b.jpg, which is not in the repo')])
  })

  it('fails on a file left behind by a row deleted by hand', () => {
    write('data/squares.csv', 'id,photo\nS002,\n')
    expect(messages()).toEqual([expect.stringContaining(`${PHOTO} is not the photo of any row`)])
  })

  it('fails on a photo over the size limit, such as a camera original dropped in by hand', () => {
    write(PHOTO, new Uint8Array(IMAGE_MAX_BYTES + 1))
    expect(messages()).toEqual([expect.stringContaining('a photo must be under 150 KB')])
  })
})
