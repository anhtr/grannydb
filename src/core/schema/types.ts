/**
 * Field types the app knows how to render, validate and store.
 *
 * Adding a type is an entry in `ui/fields.tsx` and a case in `validateValue`. `image` is the one
 * type whose cell is not the whole value: the cell holds a repo path and the bytes are a file beside
 * the CSVs, which is why it also has rules of its own in `core/image`.
 */
export type FieldType =
  | 'id'
  | 'text'
  | 'textarea'
  | 'number'
  | 'date'
  | 'bool'
  | 'enum'
  | 'ref'
  | 'reflist'
  | 'color'
  | 'colorlist'
  | 'url'
  | 'image'

export interface FieldDef {
  key: string
  label: string
  type: FieldType
  /** Show this field as a column/line in list views. */
  list?: boolean
  /** Offer this field as a filter control. */
  filter?: boolean
  required?: boolean
  help?: string
  default?: string
  /** `enum` only. */
  options?: string[]
  /** `ref` and `reflist` only: which table the value points at. */
  refTable?: string
  /** `reflist`/`colorlist` only: separator used inside the single cell. Defaults to ';'. */
  separator?: string
  /** `date` only: prefill today's date on new records. */
  defaultToday?: boolean
  /**
   * `number` only: the value is a running count, moved by one far more often than it is retyped -
   * skeins left. The form puts a - and a + either side of the box, and the record page gets the same
   * pair with each tap saved at once, so using up a skein is one tap on the yarn's page and not a
   * trip through the form. See `stepCount`.
   */
  stepper?: boolean
  /**
   * `ref` only: offer a "+ New <thing>" affordance that creates a row in `refTable` (setting only
   * its title field) without leaving the current form. For a target table where most rows are
   * one-offs — a design used by exactly one square — a separate create screen is pure friction.
   */
  quickCreate?: boolean
  /**
   * `ref`/`reflist` only: which fields on the *referenced* row the picker's live search matches
   * against, e.g. a square's `design_id` searching the design's `name` and `source`. Omit to search
   * every field on the referenced row.
   */
  searchFields?: string[]
  /**
   * `ref` only: fields on the *referenced* row to show as a small annotation line under the chip on
   * the record detail page, e.g. a square's `design_id` showing the design's `source` and
   * `construction_type` so that context is visible without opening the design itself. Resolved the
   * same way a filter/sort label is (`refDisplayLabel`) — a nested `ref` shows its own title, not its
   * raw id. Detail view only; list rows and edit forms are unaffected.
   */
  detailFields?: string[]
  /**
   * `ref`/`reflist` only: fields on the *referenced* row shown as a second, smaller line under each
   * option in the picker, e.g. a design's source, or how many skeins are left of a yarn - what tells
   * two similar options apart at the moment of choosing. Kept apart from `detailFields` because the
   * two answer different questions: a yarn's stock matters while picking it and is noise under the
   * chip on a finished square's page. Formatted by `refAnnotation`, the same as `detailFields`.
   */
  pickerFields?: string[]
  /** Offer this field as a sort option in list views, alongside the built-in id and name sorts. */
  sortable?: boolean
  /**
   * When this field's own value is blank, read it instead by hopping through a `ref` field on this
   * row to a field on the row it points at — e.g. a square's blank `construction_type` falling back
   * to its design's. See `effectiveValue` in `core/schema/search.ts`.
   */
  inheritFrom?: InheritFromDef
}

/**
 * Where a blank field falls back to: `via` names a `ref` field on the same table, `throughField`
 * names the field to read on the row that `ref` points at. One hop only, same restriction as
 * `DerivedFilterDef` and for the same reason — a chain would need a second mechanism.
 */
export interface InheritFromDef {
  via: string
  throughField: string
}

/**
 * A filter computed by hopping through a `ref` field to a field on the table it points at, for
 * filtering by something this table does not store directly — e.g. a square's design's source.
 */
export interface DerivedFilterDef {
  key: string
  label: string
  /** A `ref` field on this table to hop through, e.g. "design_id". */
  via: string
  /** Field on the hopped-to table to read and offer as filter options, e.g. "source". */
  throughField: string
}

/**
 * A date per status — when the row *reached* each stage of its workflow, e.g. a square's done date and
 * blocked date. `field` is the `enum` field holding the status; `dates` maps a status to the `date`
 * field recording it. Workflow order is the status field's `options` order. `implies` names statuses
 * a status can't be reached without, whose dates fill in alongside it when blank — a square can't be
 * blocked without being done. See `core/schema/statusDates.ts` for the rules this turns on.
 */
export interface StatusDatesDef {
  field: string
  dates: Record<string, string>
  implies?: Record<string, string[]>
}

export interface TableSchema {
  table: string
  /** Path of the CSV inside the data repo, e.g. `data/squares.csv`. */
  file: string
  label: string
  labelSingular: string
  icon?: string
  idField: string
  idPrefix: string
  idPadding: number
  /** Field used as the headline in list views. */
  titleField: string
  /**
   * Shown instead when `titleField` is blank, e.g. `"{product_id} ({name})"`. `{key}` interpolates
   * another field on the same row. Falls back to the row id if the referenced fields are also blank.
   */
  titleFallback?: string
  subtitleField?: string
  /** Field holding a hex colour, used to draw a swatch. */
  swatchField?: string
  /**
   * Field holding a colourway's drawing pattern (`solid`/`print`/`speckled`), read alongside
   * `swatchField` wherever that field is drawn — see `colourStyle` in `ui/components.tsx`.
   */
  patternField?: string
  /**
   * Keep this table out of the bottom nav. For a table that exists mainly as a lookup for other
   * tables' `ref` fields (few rows, rarely browsed on its own), a tab is pure clutter — it is still
   * fully addressable at `/<table>` and reachable by tapping a `ref` chip that points at it.
   */
  hideFromNav?: boolean
  /**
   * Which of this table's own fields the list search box matches against. Omit to search every
   * field — right for a table with few enough fields that "search everything" is the honest default.
   */
  searchFields?: string[]
  /** Filters computed by hopping through a `ref` field rather than read off a column directly. */
  derivedFilters?: DerivedFilterDef[]
  /**
   * Sort applied the first time this table's list is opened on a device, before any sort the person
   * picks themselves gets saved locally (see `core/prefs`). `key` is `"id"`, `"title"`, or a field
   * marked `"sortable": true`. Omit to fall back to the built-in id sort. `thenBy` is an optional
   * second key, same restriction, that breaks ties on `key` — e.g. squares sort by main colour, then
   * by construction within a colour — but only while the list is still showing this exact default;
   * picking a different sort from the dropdown reverts to the generic title/id tie-break every sort
   * gets. See `sortRows` in `ui/RecordList.tsx`.
   */
  defaultSort?: { key: string; direction?: 'asc' | 'desc'; thenBy?: string; thenDirection?: 'asc' | 'desc' }
  statusDates?: StatusDatesDef
  fields: FieldDef[]
}

export interface SchemaSet {
  version: number
  tables: Record<string, TableSchema>
  order: string[]
}

export function fieldByKey(schema: TableSchema, key: string): FieldDef | undefined {
  return schema.fields.find((f) => f.key === key)
}

export function listFields(schema: TableSchema): FieldDef[] {
  return schema.fields.filter((f) => f.list)
}

export function filterFields(schema: TableSchema): FieldDef[] {
  return schema.fields.filter((f) => f.filter)
}

export function sortableFields(schema: TableSchema): FieldDef[] {
  return schema.fields.filter((f) => f.sortable)
}

/** Column order the writer should use for a table it has a schema for. */
export function schemaColumns(schema: TableSchema): string[] {
  return schema.fields.map((f) => f.key)
}

/**
 * The headline to show for a row: `titleField` if set, else `titleFallback` with its `{key}`
 * placeholders filled in, else the row id. Centralised so every list, chip and quick-create shares
 * one rule instead of each screen re-deciding what "blank" means.
 */
export function titleFor(schema: TableSchema, row: Record<string, string>): string {
  const direct = (row[schema.titleField] ?? '').trim()
  if (direct !== '') return direct

  const template = schema.titleFallback
  if (template) {
    const keys = [...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1])
    if (keys.some((key) => (row[key] ?? '').trim() !== '')) {
      return template.replace(/\{(\w+)\}/g, (_, key: string) => row[key] ?? '')
    }
  }

  return row[schema.idField] ?? ''
}
