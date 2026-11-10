import type { CsvTable } from '../csv'
import type { FieldDef, SchemaSet, TableSchema } from '../schema'

/**
 * Where a photo lives in the repo, and what its name says.
 *
 *   {dataDir}/images/{table}/{rowId}-{token}.jpg      data/images/squares/S012-a1b2c3d4e5f6.jpg
 *
 * The name is **immutable**: a path is written once and never written again. Replacing a photo
 * makes a new token and so a new path, which turns "the bytes changed" into "a cell changed" - the
 * one kind of change the queue, the merge and the commit message already know how to carry. It is
 * the same trick as a content-hashed asset filename, and it buys the same thing: a cached copy can
 * never be stale, because the name it was cached under will never mean anything else.
 *
 * The row id is in the name only for people - it keeps the folder readable and makes "one photo,
 * one square" something you can see in a directory listing. Nothing parses it back out to decide
 * which row a file belongs to; the CSV cell is the only pointer.
 */

/** What the encoder aims for. A size, not a resolution: every photo costs the repo the same. */
export const IMAGE_TARGET_BYTES = 100_000

/**
 * What the data check refuses. Above the target because a hand-added file is not expected to hit it
 * exactly, and low enough that a camera original (megabytes, with its GPS position still inside)
 * cannot be committed by accident.
 */
export const IMAGE_MAX_BYTES = 150_000

const TOKEN_LENGTH = 12
const TOKEN_PATH_RE = /^(.+)\/([^/]+)-([0-9a-f]{12})\.jpg$/

export function imageRoot(dataDir: string): string {
  return `${dataDir}/images`
}

export function imageDir(dataDir: string, table: string): string {
  return `${imageRoot(dataDir)}/${table}`
}

/**
 * Twelve random hex characters. Random, not a hash of the bytes: a canvas encodes the same picture
 * differently on different devices, so a content hash would not make two uploads meet anyway, and
 * `crypto.subtle` does not exist on a plain-http origin - which is what a phone pointed at the dev
 * server over the LAN is. `getRandomValues` does.
 */
export function newImageToken(): string {
  const bytes = new Uint8Array(TOKEN_LENGTH / 2)
  if (typeof crypto !== 'undefined' && 'getRandomValues' in crypto) crypto.getRandomValues(bytes)
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export function imagePath(dataDir: string, table: string, rowId: string, token: string): string {
  return `${imageDir(dataDir, table)}/${rowId}-${token}.jpg`
}

export interface ImagePathParts {
  dir: string
  rowId: string
  token: string
}

/** The parts of a path this app named, or null for one it did not (a file added by hand). */
export function parseImagePath(path: string): ImagePathParts | null {
  const match = TOKEN_PATH_RE.exec(path)
  return match ? { dir: match[1], rowId: match[2], token: match[3] } : null
}

/**
 * The same photo under another row's id - for a new record renumbered at sync time (see
 * `renumberChanges`). The token is kept, which is why the device's copy of the bytes is keyed by it
 * (`photoKey`) and does not have to move. A path this app did not name comes back unchanged.
 */
export function withRowId(path: string, rowId: string): string {
  const parts = parseImagePath(path)
  return parts ? `${parts.dir}/${rowId}-${parts.token}.jpg` : path
}

/**
 * What the device files a photo's bytes under. The token where there is one, so a renumbered path
 * still finds its bytes; the whole path for a hand-named file, which is already in the repo and so
 * is never renumbered.
 */
export function photoKey(path: string): string {
  return parseImagePath(path)?.token ?? path
}

/** The file name alone, for places where the folder is noise (a commit message line). */
export function imageFileName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

export function imageFields(schema: TableSchema): FieldDef[] {
  return schema.fields.filter((f) => f.type === 'image')
}

/** One row pointing at one file. */
export interface ImageRef {
  path: string
  table: string
  rowId: string
  field: string
}

/** Every photo the tables point at, in table then row order. Blank cells are not references. */
export function imageRefs(schemas: SchemaSet, tables: Readonly<Record<string, CsvTable>>): ImageRef[] {
  const refs: ImageRef[] = []
  for (const name of schemas.order) {
    const schema = schemas.tables[name]
    const table = tables[name]
    if (!schema || !table) continue
    const fields = imageFields(schema)
    if (fields.length === 0) continue
    for (const row of table.rows) {
      for (const field of fields) {
        const path = (row[field.key] ?? '').trim()
        if (path !== '') refs.push({ path, table: name, rowId: row[schema.idField] ?? '', field: field.key })
      }
    }
  }
  return refs
}
