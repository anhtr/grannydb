import type { CsvTable } from '../csv'
import type { Issue, SchemaSet } from '../schema'
import { imageDir, imageRefs, imageRoot } from './paths'

/**
 * The part of the data contract that is about files, not cells.
 *
 * Every other rule can be checked by reading the CSVs. This one cannot: a photo is a cell *and* a
 * file, and either can exist without the other - a path typed by hand, a file dropped into the
 * folder, a row deleted in a spreadsheet with its photo left behind. So the check takes the set of
 * files that exist as well as the tables, and holds the two to a **one-to-one** rule:
 *
 *   - a cell must point at a file that exists, in its own table's folder
 *   - a file must be pointed at by exactly one row
 *
 * It is referential integrity in both directions, where a `ref` field only needs one: nothing is
 * harmed by a yarn no square uses, but a photo no row points at is 100 KB that nothing will ever
 * show or clean up.
 *
 * `files` is every path that exists; anything outside `{dataDir}/images/` is ignored. In CI it comes
 * from the disk and a problem fails the build; in the app it comes from the tree a sync is about to
 * write and a problem is a warning, like every other issue found at sync time.
 */
export function validateImages(
  schemas: SchemaSet,
  tables: Readonly<Record<string, CsvTable>>,
  files: Iterable<string>,
  dataDir: string,
): Issue[] {
  const issues: Issue[] = []
  const root = `${imageRoot(dataDir)}/`
  const existing = new Set([...files].filter((path) => path.startsWith(root)))
  const owner = new Map<string, string>()

  for (const ref of imageRefs(schemas, tables)) {
    const label = schemas.tables[ref.table]?.fields.find((f) => f.key === ref.field)?.label ?? ref.field
    const where = { table: ref.table, rowId: ref.rowId, field: ref.field }
    const dir = `${imageDir(dataDir, ref.table)}/`

    if (!ref.path.startsWith(dir)) {
      issues.push({ ...where, message: `${label} is "${ref.path}", which is not under ${dir}` })
    } else if (!existing.has(ref.path)) {
      issues.push({ ...where, message: `${label} points at ${ref.path}, which is not in the repo` })
    }

    const first = owner.get(ref.path)
    if (first === undefined) owner.set(ref.path, `${ref.table}/${ref.rowId}`)
    else issues.push({ ...where, message: `${label} is ${ref.path}, which ${first} already uses - one file, one row` })
  }

  for (const path of [...existing].sort()) {
    if (owner.has(path)) continue
    // Filed under the table whose folder it sits in, so the message lands beside that table's others.
    const folder = path.slice(root.length).split('/')[0]
    issues.push({
      table: schemas.tables[folder] ? folder : 'images',
      rowId: '',
      message: `${path} is not the photo of any row - delete the file, or point a row at it`,
    })
  }

  return issues
}
