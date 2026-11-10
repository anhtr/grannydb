import type { DerivedFilterDef, FieldDef, FieldType, InheritFromDef, SchemaSet, StatusDatesDef, TableSchema } from './types'

export class SchemaError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SchemaError'
  }
}

const FIELD_TYPES: readonly FieldType[] = [
  'id', 'text', 'textarea', 'number', 'date', 'bool', 'enum', 'ref', 'reflist', 'color', 'colorlist', 'url', 'image',
]

function str(obj: Record<string, unknown>, key: string, where: string): string {
  const v = obj[key]
  if (typeof v !== 'string' || v.length === 0) {
    throw new SchemaError(`${where}: "${key}" must be a non-empty string`)
  }
  return v
}

function parseField(raw: unknown, where: string): FieldDef {
  if (typeof raw !== 'object' || raw === null) throw new SchemaError(`${where}: field must be an object`)
  const o = raw as Record<string, unknown>
  const key = str(o, 'key', where)
  const type = str(o, 'type', `${where}.${key}`) as FieldType
  if (!FIELD_TYPES.includes(type)) {
    throw new SchemaError(`${where}.${key}: unknown field type "${type}"`)
  }
  if (type === 'enum' && !Array.isArray(o.options)) {
    throw new SchemaError(`${where}.${key}: enum fields need an "options" array`)
  }
  if ((type === 'ref' || type === 'reflist') && typeof o.refTable !== 'string') {
    throw new SchemaError(`${where}.${key}: ${type} fields need a "refTable"`)
  }
  const inheritFrom =
    o.inheritFrom !== undefined ? parseInheritFrom(o.inheritFrom, `${where}.${key}.inheritFrom`) : undefined
  return {
    key,
    label: str(o, 'label', `${where}.${key}`),
    type,
    list: o.list === true,
    filter: o.filter === true,
    required: o.required === true,
    help: typeof o.help === 'string' ? o.help : undefined,
    default: typeof o.default === 'string' ? o.default : undefined,
    options: Array.isArray(o.options) ? (o.options as string[]) : undefined,
    refTable: typeof o.refTable === 'string' ? o.refTable : undefined,
    separator: typeof o.separator === 'string' ? o.separator : undefined,
    defaultToday: o.defaultToday === true,
    stepper: o.stepper === true,
    quickCreate: o.quickCreate === true,
    searchFields: Array.isArray(o.searchFields) ? (o.searchFields as string[]) : undefined,
    detailFields: Array.isArray(o.detailFields) ? (o.detailFields as string[]) : undefined,
    pickerFields: Array.isArray(o.pickerFields) ? (o.pickerFields as string[]) : undefined,
    sortable: o.sortable === true,
    inheritFrom,
  }
}

function parseInheritFrom(raw: unknown, where: string): InheritFromDef {
  if (typeof raw !== 'object' || raw === null) {
    throw new SchemaError(`${where}: "inheritFrom" must be an object`)
  }
  const o = raw as Record<string, unknown>
  return { via: str(o, 'via', where), throughField: str(o, 'throughField', where) }
}

function parseSortDirection(raw: unknown, key: string, where: string): 'asc' | 'desc' | undefined {
  if (raw !== undefined && raw !== 'asc' && raw !== 'desc') {
    throw new SchemaError(`${where}: "${key}" must be "asc" or "desc"`)
  }
  return raw
}

function parseDefaultSort(
  raw: unknown,
  where: string,
): { key: string; direction?: 'asc' | 'desc'; thenBy?: string; thenDirection?: 'asc' | 'desc' } {
  if (typeof raw !== 'object' || raw === null) throw new SchemaError(`${where}: "defaultSort" must be an object`)
  const o = raw as Record<string, unknown>
  return {
    key: str(o, 'key', where),
    direction: parseSortDirection(o.direction, 'direction', where),
    thenBy: typeof o.thenBy === 'string' ? o.thenBy : undefined,
    thenDirection: parseSortDirection(o.thenDirection, 'thenDirection', where),
  }
}

function parseDerivedFilter(raw: unknown, where: string): DerivedFilterDef {
  if (typeof raw !== 'object' || raw === null) {
    throw new SchemaError(`${where}: derived filter must be an object`)
  }
  const o = raw as Record<string, unknown>
  return {
    key: str(o, 'key', where),
    label: str(o, 'label', where),
    via: str(o, 'via', where),
    throughField: str(o, 'throughField', where),
  }
}

/** Every name in `statusDates` must be a real status and a real `date` field, or the rules it drives
 * would silently check nothing. */
function parseStatusDates(raw: unknown, fields: FieldDef[], where: string): StatusDatesDef {
  if (typeof raw !== 'object' || raw === null) throw new SchemaError(`${where}: "statusDates" must be an object`)
  const o = raw as Record<string, unknown>
  const field = str(o, 'field', where)
  const statusField = fields.find((f) => f.key === field)
  if (statusField?.type !== 'enum') throw new SchemaError(`${where}: "field" "${field}" is not an enum field`)
  const options = statusField.options ?? []
  const isStatus = (status: string) => {
    if (!options.includes(status)) throw new SchemaError(`${where}: "${status}" is not an option of "${field}"`)
  }
  if (typeof o.dates !== 'object' || o.dates === null) throw new SchemaError(`${where}: "dates" must be an object`)
  const dates: Record<string, string> = {}
  for (const [status, key] of Object.entries(o.dates as Record<string, unknown>)) {
    isStatus(status)
    if (typeof key !== 'string' || fields.find((f) => f.key === key)?.type !== 'date') {
      throw new SchemaError(`${where}.dates: "${status}" must name a date field`)
    }
    dates[status] = key
  }
  let implies: Record<string, string[]> | undefined
  if (o.implies !== undefined) {
    if (typeof o.implies !== 'object' || o.implies === null) throw new SchemaError(`${where}: "implies" must be an object`)
    implies = {}
    for (const [status, list] of Object.entries(o.implies as Record<string, unknown>)) {
      isStatus(status)
      if (!Array.isArray(list) || !list.every((s) => typeof s === 'string' && dates[s] !== undefined)) {
        throw new SchemaError(`${where}.implies: "${status}" must list statuses that have dates`)
      }
      implies[status] = list as string[]
    }
  }
  return { field, dates, implies }
}

export function parseTableSchema(raw: unknown): TableSchema {
  if (typeof raw !== 'object' || raw === null) throw new SchemaError('schema must be an object')
  const o = raw as Record<string, unknown>
  const table = str(o, 'table', 'schema')
  const where = `schema[${table}]`

  if (!Array.isArray(o.fields) || o.fields.length === 0) {
    throw new SchemaError(`${where}: "fields" must be a non-empty array`)
  }
  const fields = o.fields.map((f) => parseField(f, where))

  const seen = new Set<string>()
  for (const f of fields) {
    if (seen.has(f.key)) throw new SchemaError(`${where}: duplicate field "${f.key}"`)
    seen.add(f.key)
  }

  const idField = str(o, 'idField', where)
  if (!seen.has(idField)) throw new SchemaError(`${where}: idField "${idField}" is not a field`)

  const titleField = typeof o.titleField === 'string' ? o.titleField : idField
  if (!seen.has(titleField)) throw new SchemaError(`${where}: titleField "${titleField}" is not a field`)

  const defaultSort =
    o.defaultSort !== undefined ? parseDefaultSort(o.defaultSort, `${where}.defaultSort`) : undefined
  const checkSortKey = (key: string, prop: string) => {
    if (key === 'id' || key === 'title') return
    const sortField = fields.find((f) => f.key === key)
    if (!sortField?.sortable) {
      throw new SchemaError(`${where}.defaultSort: "${prop}" "${key}" is not "id", "title", or a sortable field`)
    }
  }
  if (defaultSort) {
    checkSortKey(defaultSort.key, 'key')
    if (defaultSort.thenBy) checkSortKey(defaultSort.thenBy, 'thenBy')
  }

  return {
    table,
    file: str(o, 'file', where),
    label: str(o, 'label', where),
    labelSingular: typeof o.labelSingular === 'string' ? o.labelSingular : str(o, 'label', where),
    icon: typeof o.icon === 'string' ? o.icon : undefined,
    idField,
    idPrefix: typeof o.idPrefix === 'string' ? o.idPrefix : '',
    idPadding: typeof o.idPadding === 'number' ? o.idPadding : 3,
    titleField,
    titleFallback: typeof o.titleFallback === 'string' ? o.titleFallback : undefined,
    subtitleField: typeof o.subtitleField === 'string' ? o.subtitleField : undefined,
    swatchField: typeof o.swatchField === 'string' ? o.swatchField : undefined,
    patternField: typeof o.patternField === 'string' ? o.patternField : undefined,
    hideFromNav: o.hideFromNav === true,
    searchFields: Array.isArray(o.searchFields) ? (o.searchFields as string[]) : undefined,
    derivedFilters: Array.isArray(o.derivedFilters)
      ? o.derivedFilters.map((f) => parseDerivedFilter(f, `${where}.derivedFilters`))
      : undefined,
    defaultSort,
    statusDates: o.statusDates !== undefined ? parseStatusDates(o.statusDates, fields, `${where}.statusDates`) : undefined,
    fields,
  }
}

/**
 * Build the schema set from the manifest plus one JSON per table.
 *
 * Cross-table checks happen here rather than per-file, because a `ref` pointing at a table that
 * does not exist is only detectable once every schema is in hand.
 */
export function buildSchemaSet(manifest: unknown, rawTables: Record<string, unknown>): SchemaSet {
  if (typeof manifest !== 'object' || manifest === null) throw new SchemaError('tables.json must be an object')
  const m = manifest as Record<string, unknown>
  if (!Array.isArray(m.tables)) throw new SchemaError('tables.json: "tables" must be an array')
  const order = m.tables as string[]

  const tables: Record<string, TableSchema> = {}
  for (const name of order) {
    const raw = rawTables[name]
    if (raw === undefined) throw new SchemaError(`tables.json lists "${name}" but no schema was loaded for it`)
    const schema = parseTableSchema(raw)
    if (schema.table !== name) {
      throw new SchemaError(`schema[${name}]: "table" says "${schema.table}"`)
    }
    tables[name] = schema
  }

  for (const schema of Object.values(tables)) {
    for (const field of schema.fields) {
      if (field.refTable && !tables[field.refTable]) {
        throw new SchemaError(
          `schema[${schema.table}].${field.key}: refTable "${field.refTable}" is not a known table`,
        )
      }
    }
  }

  // A ref field's detailFields and pickerFields name fields on the table it points at. A misspelt
  // key would otherwise just show nothing, which reads as "that row is blank" - so it is an error.
  for (const schema of Object.values(tables)) {
    for (const field of schema.fields) {
      for (const knob of ['detailFields', 'pickerFields'] as const) {
        const keys = field[knob]
        if (!keys) continue
        const where = `schema[${schema.table}].${field.key}.${knob}`
        if (!field.refTable) throw new SchemaError(`${where}: only a ref or reflist field can set this`)
        for (const key of keys) {
          if (!tables[field.refTable].fields.some((f) => f.key === key)) {
            throw new SchemaError(`${where}: "${key}" is not a field on "${field.refTable}"`)
          }
        }
      }
    }
  }

  // Derived filters hop through a ref field to a field on the table it points at, so both ends have
  // to exist — checkable only once every schema is loaded, same as the refTable check above.
  for (const schema of Object.values(tables)) {
    for (const filter of schema.derivedFilters ?? []) {
      const where = `schema[${schema.table}].derivedFilters.${filter.key}`
      const viaField = schema.fields.find((f) => f.key === filter.via)
      if (!viaField || !viaField.refTable) {
        throw new SchemaError(`${where}: "via" must name a ref field on "${schema.table}"`)
      }
      const viaSchema = tables[viaField.refTable]
      if (!viaSchema.fields.some((f) => f.key === filter.throughField)) {
        throw new SchemaError(
          `${where}: "throughField" "${filter.throughField}" is not a field on "${viaField.refTable}"`,
        )
      }
    }
  }

  // A field's inheritFrom hops through a ref field the same way a derived filter does, so both ends
  // have to exist — checked here for the same reason.
  for (const schema of Object.values(tables)) {
    for (const field of schema.fields) {
      if (!field.inheritFrom) continue
      const where = `schema[${schema.table}].${field.key}.inheritFrom`
      const viaField = schema.fields.find((f) => f.key === field.inheritFrom!.via)
      if (!viaField || !viaField.refTable) {
        throw new SchemaError(`${where}: "via" must name a ref field on "${schema.table}"`)
      }
      const viaSchema = tables[viaField.refTable]
      if (!viaSchema.fields.some((f) => f.key === field.inheritFrom!.throughField)) {
        throw new SchemaError(
          `${where}: "throughField" "${field.inheritFrom!.throughField}" is not a field on "${viaField.refTable}"`,
        )
      }
    }
  }

  return { version: typeof m.version === 'number' ? m.version : 1, tables, order }
}

/** Path of a table's schema file, given the manifest path convention. */
export function schemaPath(dataDir: string, table: string): string {
  return `${dataDir}/schema/${table}.json`
}

export function manifestPath(dataDir: string): string {
  return `${dataDir}/schema/tables.json`
}
