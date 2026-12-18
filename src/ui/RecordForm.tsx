import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CsvRow } from '../core/csv'
import { changeStatus, effectiveValue, fieldByKey, fillStatusDates, statusDateIssues, validateValue } from '../core/schema'
import type { FieldDef, ResolveRef, TableSchema } from '../core/schema'
import { imageFields, withRowId } from '../core/image'
import { appStore } from '../core/store'
import { useAppState, useRefIds, useResolveRef, useRow, useTableSchema, useToday } from '../app/hooks'
import { goBack, setLeaveGuard, useNavigate } from '../app/router'
import { Button, ErrorNote, FieldShell, Spinner } from './components'
import { DraftReporterContext, rendererFor } from './fields'
import { notify } from './toast'

function initialValues(schema: TableSchema, row: CsvRow | null, newId: string, todayDate: string): CsvRow {
  const values: CsvRow = {}
  for (const field of schema.fields) {
    if (row) {
      values[field.key] = row[field.key] ?? ''
    } else if (field.key === schema.idField) {
      values[field.key] = newId
    } else if (field.type === 'date' && field.defaultToday) {
      values[field.key] = todayDate
    } else {
      values[field.key] = field.default ?? ''
    }
  }
  // A new row starts with its default status already dated today, like any `defaultToday` field.
  return row ? values : fillStatusDates(schema, values, todayDate)
}

/**
 * A note under a field that inherits its value when left blank, read live off the draft — so
 * changing the `via` field (e.g. picking a different design) updates what "blank" would resolve to
 * before the form is even saved.
 */
function InheritHint({
  field,
  schema,
  draft,
  resolve,
}: {
  field: FieldDef
  schema: TableSchema
  draft: CsvRow
  resolve: ResolveRef
}) {
  if ((draft[field.key] ?? '') !== '') return null
  const { value, inherited } = effectiveValue(schema, field, draft, resolve)
  if (!inherited) return null
  const viaField = fieldByKey(schema, field.inheritFrom!.via)
  return (
    <p className="mt-1.5 text-xs text-muted">
      Blank inherits <strong>{value}</strong> from the {viaField ? viaField.label.toLowerCase() : 'linked record'}.
    </p>
  )
}

/**
 * The one form in the app.
 *
 * Every table gets its editor from its schema, so adding a field to `squares.json` puts a control
 * on this form with no code change. That is the whole reason the schema is data.
 */
export function RecordForm({ table, id }: { table: string; id?: string }) {
  const state = useAppState()
  const schema = useTableSchema(table)
  const existing = useRow(table, id)
  const navigate = useNavigate()
  const resolve = useResolveRef()

  const newId = useMemo(
    () => (id ? '' : appStore.nextIdFor(table)),
    // Recompute once the data is in; the next id depends on what already exists.
    [id, table, state.data[table]],
  )

  // Only the fields touched on this form, not a copy of the whole row. Everything else is read live
  // off the record, so when the data underneath is re-read mid-edit (after a sync, or on coming back
  // to the app - see `refresh.ts`) an untouched field shows, and on save leaves alone, whatever
  // another device has since written to it. A full copy taken at the first keystroke would write
  // every stale field back over the newer one.
  const [edits, setEdits] = useState<CsvRow | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)

  // Ids available in each referenced table, so a `ref` pointing nowhere is caught before saving.
  const refIds = useRefIds()
  const todayDate = useToday()

  // Whether there are edits that leaving would throw away. A ref, so the guard installed once below
  // always reads the latest answer; cleared on save so the form's own navigation is not questioned.
  const unsaved = useRef(false)
  // Inline "+ New …" drafts with edits in them (see `DraftReporterContext`): leaving would lose those
  // too, even on a form whose own fields are untouched.
  const dirtyDrafts = useRef(new Set<string>())
  const reportDraft = useCallback((key: string, dirty: boolean) => {
    if (dirty) dirtyDrafts.current.add(key)
    else dirtyDrafts.current.delete(key)
  }, [])
  useEffect(() => {
    const hasUnsaved = () => unsaved.current || dirtyDrafts.current.size > 0
    const confirmLeave = () => !hasUnsaved() || window.confirm('Discard your unsaved changes?')
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!hasUnsaved()) return
      e.preventDefault()
      // Safari still asks only when this is set, whatever the spec says about `preventDefault`.
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    const clearGuard = setLeaveGuard(confirmLeave)
    return () => {
      clearGuard()
      window.removeEventListener('beforeunload', onBeforeUnload)
    }
  }, [])

  if (!schema) return <Spinner label="Loading schema" />
  if (id && !existing) {
    return <ErrorNote>No {schema.labelSingular.toLowerCase()} with id {id}.</ErrorNote>
  }

  const initial = initialValues(schema, existing, newId, todayDate)
  const current = edits ? { ...initial, ...edits } : initial
  const recordId = current[schema.idField] || newId
  unsaved.current = edits !== null && Object.keys(edits).some((key) => edits[key] !== (initial[key] ?? ''))

  const setField = (key: string, value: string) => {
    // Changing the status also dates it (and clears any later status's date) — see `changeStatus`.
    const statusDates = schema.statusDates
    const touched = statusDates && key === statusDates.field ? [key, ...Object.values(statusDates.dates)] : [key]
    const next = statusDates && key === statusDates.field ? changeStatus(schema, current, value, todayDate) : { ...current, [key]: value }
    setEdits({ ...edits, ...Object.fromEntries(touched.map((k) => [k, next[k] ?? ''])) })
    setErrors((prev) => {
      if (!touched.some((k) => prev[k])) return prev
      const next = { ...prev }
      for (const k of touched) delete next[k]
      return next
    })
  }

  const onSave = async (form: HTMLFormElement) => {
    // An inline "+ New …" with something typed in it is not saved past. Saving the record would leave
    // the page and lose it, or, when the leave guard keeps you here, save the record without it and
    // quietly move this form on to the next id, so the record you finish ends up as a second one.
    // Enter is meant to be kept inside that inline form (see `QuickCreate`), but Android's keyboard
    // can send its Go key as a key the browser does not call Enter, and the browser submits this
    // form instead. A submit from inside it adds the new row, as Enter would; any other waits for it.
    if (dirtyDrafts.current.size > 0) {
      const focused = document.activeElement
      const inside = focused instanceof Element ? focused.closest<HTMLElement>('[data-quick-create]') : null
      if (inside && form.contains(inside)) {
        inside.querySelector<HTMLButtonElement>('[data-quick-create-add]')?.click()
        return
      }
      const pending = form.querySelector<HTMLElement>('[data-quick-create]')
      notify(`Add the new ${pending?.dataset.quickCreate ?? 'row'} first, or cancel it`, { tone: 'warn' })
      pending?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      return
    }

    // A new record nobody has filled in is not saved. On a phone the "New …" button on the list sits
    // where Save sits on this form, so a double tap on it opens the form and saves it in one go, as a
    // row holding nothing but its defaults. Nothing a person means to keep looks like that, and the id
    // it would take is never given out again.
    if (!existing && !unsaved.current) {
      notify(`Fill in something before saving this ${schema.labelSingular.toLowerCase()}`, { tone: 'warn' })
      return
    }

    const found: Record<string, string> = {}
    for (const field of schema.fields) {
      const message = validateValue(
        field,
        current[field.key] ?? '',
        field.refTable ? refIds[field.refTable] : undefined,
      )
      if (message) found[field.key] = message
    }
    for (const { field, message } of statusDateIssues(schema, current)) found[field] ??= message
    setErrors(found)
    const firstError = schema.fields.find((f) => found[f.key])
    if (firstError) {
      // The problem is often a screen or two above Save, so take you to it rather than leave the
      // only sign of it out of view.
      const inputId = `f-${table}-${firstError.key}`
      document.querySelector(`label[for="${inputId}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
      document.getElementById(inputId)?.focus({ preventScroll: true })
      return
    }

    setSaving(true)
    // Save on an untouched form queues nothing, so it should not claim to have saved anything.
    const changed = unsaved.current
    try {
      // A new record is written whole, defaults included; an existing one only where it was edited.
      const values = existing ? (edits ?? {}) : { ...current }
      if (!existing) {
        // A photo is named after the id the form showed when it was picked, and a re-read while the
        // form was open can have moved the id on. Rename to match; the bytes are filed by token.
        for (const field of imageFields(schema)) {
          if (values[field.key]) values[field.key] = withRowId(values[field.key], recordId)
        }
      }
      await appStore.save(table, recordId, values)
      unsaved.current = false
      if (changed) notify(`${existing ? 'Saved' : 'Added'} ${schema.labelSingular.toLowerCase()} ${recordId}`)
      navigate(`/${table}/${recordId}`, { replace: true })
    } finally {
      setSaving(false)
    }
  }

  return (
    <DraftReporterContext.Provider value={reportDraft}>
      <form
        className="pb-28"
        onSubmit={(e) => {
          e.preventDefault()
          void onSave(e.currentTarget)
        }}
      >
        <div className="mx-4 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card">
          {schema.fields.map((field) => {
            const { Input } = rendererFor(field)
            const inputId = `f-${table}-${field.key}`
            return (
              <FieldShell
                key={field.key}
                label={field.label}
                help={field.help}
                error={errors[field.key]}
                htmlFor={inputId}
                inlineLabel={field.type === 'bool'}
              >
                <Input
                  field={field}
                  value={current[field.key] ?? ''}
                  onChange={(v) => setField(field.key, v)}
                  id={inputId}
                  row={current}
                  schema={schema}
                />
                {field.inheritFrom ? (
                  <InheritHint field={field} schema={schema} draft={current} resolve={resolve} />
                ) : null}
              </FieldShell>
            )
          })}
        </div>

        {/* Sticky so Save is always in thumb reach on a long form. Rides on the footer's measured height
            (see `useFooterHeight` in App.tsx), which already pads for the home indicator. */}
        <div className="fixed inset-x-0 bottom-[var(--footer-height,4rem)] z-20 border-t border-line bg-paper/95 px-4 py-3 backdrop-blur">
          <div className="mx-auto flex max-w-2xl gap-3">
            <Button
              variant="ghost"
              className="flex-1"
              onClick={() => goBack(id ? `/${table}/${id}` : `/${table}`)}
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" className="flex-[2]" disabled={saving}>
              {saving ? 'Saving…' : `Save ${schema.labelSingular.toLowerCase()}`}
            </Button>
          </div>
        </div>
      </form>
    </DraftReporterContext.Provider>
  )
}
