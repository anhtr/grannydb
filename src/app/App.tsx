import { useEffect, useLayoutEffect, useRef } from 'react'
import { appStore } from '../core/store'
import type { AppState } from '../core/store'
import { findRow } from '../core/csv'
import { titleFor } from '../core/schema'
import { RecordDetail } from '../ui/RecordDetail'
import { RecordForm } from '../ui/RecordForm'
import { RecordList } from '../ui/RecordList'
import { Button, ErrorNote, Link, PageHeader, Spinner } from '../ui/components'
import { SquaresPage } from '../features/squares/SquaresPage'
import { YarnsPage } from '../features/yarns/YarnsPage'
import { YarnCombinations } from '../features/yarns/YarnCombinations'
import { DesignCombinations } from '../features/designs/DesignCombinations'
import { DesignsPage } from '../features/designs/DesignsPage'
import { StatsPage } from '../features/stats/StatsPage'
import { SettingsPage } from '../features/settings/SettingsPage'
import { SyncPage } from '../features/sync/SyncPage'
import { relativeTime } from '../ui/time'
import { Toaster } from '../ui/Toaster'
import { useAppState } from './hooks'
import { matchRoute, useRoute } from './router'
import { applyUpdate, registerServiceWorker } from './serviceWorker'
import { watchInstall } from './install'
import { ErrorBoundary } from './ErrorBoundary'

/**
 * Feature screens that are not just "a table".
 *
 * Table screens are generated from the schema instead, so adding a table to `tables.json` gives it
 * a list, a detail view, an editor and a nav tab with no code change here. `squares` overrides only
 * its list, because a row of colour swatches beats a generic title line.
 */
const FIXED_ROUTES = [
  { pattern: '/stats', title: 'Progress', render: () => <StatsPage /> },
  { pattern: '/settings', title: 'Settings', render: () => <SettingsPage /> },
  { pattern: '/sync', title: 'Pending changes', render: () => <SyncPage /> },
] as const

const TABLE_LIST_OVERRIDES: Record<string, () => React.ReactNode> = {
  squares: () => <SquaresPage />,
  yarns: () => <YarnsPage />,
  designs: () => <DesignsPage />,
}

/**
 * Read-only sections added under a table's generic detail view, the detail-page counterpart of
 * `TABLE_LIST_OVERRIDES` — except it adds to the generic view instead of replacing it, so the
 * fields, edit and delete stay schema-driven.
 */
const TABLE_DETAIL_EXTRAS: Record<string, (id: string) => React.ReactNode> = {
  yarns: (id) => <YarnCombinations yarnId={id} />,
  designs: (id) => <DesignCombinations designId={id} />,
}

export function App() {
  const state = useAppState()
  const path = useRoute()
  const footerRef = useFooterHeight()

  useEffect(() => {
    void appStore.init()
    registerServiceWorker()
    const stopInstall = watchInstall()
    const stopConnectivity = appStore.watchConnectivity()
    return () => {
      stopInstall()
      stopConnectivity()
    }
  }, [])

  return (
    <div className="mx-auto flex min-h-dvh max-w-2xl flex-col">
      {/* Before <Screen> so its reset runs first and a list can put back its own position after it. */}
      <ScrollToTop path={path} />
      {/* Keyed by route: a crash stays on the screen that crashed, and moving to another screen mounts
          a fresh boundary, so the nav below is always a way out. */}
      <ErrorBoundary key={path}>
        <Screen path={path} />
      </ErrorBoundary>
      {/* One sticky footer: the nav, with the status line riding directly above it. Two separate
          sticky elements would overlap by the safe-area inset on a phone with a home indicator. */}
      <div ref={footerRef} className="sticky bottom-0 z-30">
        <StatusBar />
        <BottomNav path={path} />
      </div>
      {state.phase === 'loading' && state.snapshot ? (
        <div className="pointer-events-none fixed inset-x-0 top-0 h-0.5 animate-pulse bg-accent" />
      ) : null}
      <Toaster />
    </div>
  )
}

/**
 * Publishes the sticky footer's height as `--footer-height`, for the things that float just above it
 * (a form's save bar, the "New" button). A fixed offset cannot be right: the footer grows by a line
 * whenever the offline or update bar shows, and by the home-indicator inset on a phone that has one,
 * and either would otherwise slide the footer over the Save button.
 */
function useFooterHeight() {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const root = document.documentElement
    const publish = () => root.style.setProperty('--footer-height', `${element.offsetHeight}px`)
    publish()
    const observer = new ResizeObserver(publish)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return ref
}

/**
 * Every screen opens at the top. Restoring scroll is left to the one screen where it matters, the list
 * (see `RecordList`), because the browser's own restoration runs before React has re-rendered the
 * list it would be restoring into, and lands on a page that is still the short record screen.
 */
function ScrollToTop({ path }: { path: string }) {
  useLayoutEffect(() => {
    if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual'
  }, [])
  useLayoutEffect(() => {
    window.scrollTo(0, 0)
  }, [path])
  return null
}

function Screen({ path }: { path: string }) {
  const state = useAppState()

  if (path === '/' || path === '') {
    return <Redirect to="/squares" />
  }

  for (const route of FIXED_ROUTES) {
    if (matchRoute(route.pattern, path)) {
      return (
        <main className="flex-1">
          <PageHeader title={route.title} action={<SyncButton />} />
          {route.render()}
        </main>
      )
    }
  }

  if (state.phase === 'loading' && !state.snapshot) {
    return (
      <main className="flex-1">
        <Spinner label="Loading data from GitHub" />
      </main>
    )
  }

  if (state.phase === 'error' && !state.snapshot) {
    return (
      <main className="flex-1 space-y-4 pt-4">
        <ErrorNote>{state.error}</ErrorNote>
        {/* Most first loads that fail do so for want of signal, not a wrong setting, so trying again
            comes first; the settings link is for when it keeps failing. `reload` puts the spinner back
            on its own, by setting the phase to loading with no snapshot. */}
        <div className="flex flex-wrap items-center gap-4 px-4">
          <Button variant="primary" onClick={() => void appStore.reload()}>
            Try again
          </Button>
          <Link to="/settings" className="text-accent underline underline-offset-2">
            Check your settings
          </Link>
        </div>
        {!state.online ? (
          <p className="px-4 text-sm text-muted">This device is offline. The app tries again by itself when it is back.</p>
        ) : null}
      </main>
    )
  }

  const schemas = state.snapshot?.schemas
  if (!schemas) return <Spinner />

  // Table routes, most specific first.
  const newMatch = matchRoute('/:table/new', path)
  if (newMatch && schemas.tables[newMatch.table]) {
    const schema = schemas.tables[newMatch.table]
    return (
      <main className="flex-1">
        <PageHeader
          title={`New ${schema.labelSingular.toLowerCase()}`}
          back={{ to: `/${newMatch.table}`, label: schema.label }}
          action={<SyncButton />}
        />
        <RecordForm key={`${newMatch.table}/new`} table={newMatch.table} />
      </main>
    )
  }

  const editMatch = matchRoute('/:table/:id/edit', path)
  if (editMatch && schemas.tables[editMatch.table]) {
    const title = recordTitle(state, editMatch.table, editMatch.id)
    return (
      <main className="flex-1">
        <PageHeader
          title={`Edit ${title}`}
          subtitle={recordSubtitle(state, editMatch.table, editMatch.id)}
          back={{ to: `/${editMatch.table}/${editMatch.id}`, label: title }}
          action={<SyncButton />}
        />
        <RecordForm key={`${editMatch.table}/${editMatch.id}`} table={editMatch.table} id={editMatch.id} />
      </main>
    )
  }

  const detailMatch = matchRoute('/:table/:id', path)
  if (detailMatch && schemas.tables[detailMatch.table]) {
    const schema = schemas.tables[detailMatch.table]
    return (
      <main className="flex-1">
        <PageHeader
          title={recordTitle(state, detailMatch.table, detailMatch.id)}
          subtitle={recordSubtitle(state, detailMatch.table, detailMatch.id)}
          back={{ to: `/${detailMatch.table}`, label: schema.label }}
          action={<SyncButton />}
        />
        {/* Keyed per record, like the list per table: following a link from one record to another
            must not carry over the first one's state - least of all an armed "Really delete". */}
        <RecordDetail
          key={`${detailMatch.table}/${detailMatch.id}`}
          table={detailMatch.table}
          id={detailMatch.id}
          extra={TABLE_DETAIL_EXTRAS[detailMatch.table]?.(detailMatch.id)}
        />
      </main>
    )
  }

  const listMatch = matchRoute('/:table', path)
  if (listMatch && schemas.tables[listMatch.table]) {
    const table = listMatch.table
    const schema = schemas.tables[table]
    const override = TABLE_LIST_OVERRIDES[table]
    return (
      <main className="flex-1">
        <PageHeader title={schema.label} action={<SyncButton />} />
        {override ? override() : <RecordList key={table} table={table} />}
      </main>
    )
  }

  return (
    <main className="flex-1">
      <PageHeader title="Not found" />
      <div className="px-4">
        <Link to="/squares" className="text-accent underline underline-offset-2">
          Back to squares
        </Link>
      </div>
    </main>
  )
}

/** A record's title for a page header - "92 (Lagoon)" rather than "Y75" - or its id if it has none. */
function recordTitle(state: AppState, table: string, id: string): string {
  const schema = state.snapshot?.schemas.tables[table]
  const data = state.data[table]
  const row = schema && data ? findRow(data, schema.idField, id) : undefined
  return (schema && row ? titleFor(schema, row) : '') || id
}

/** "Yarn · Y75" under a titled record, so the id is still on screen; just "Square" when the id is the title. */
function recordSubtitle(state: AppState, table: string, id: string): string {
  const schema = state.snapshot?.schemas.tables[table]
  if (!schema) return ''
  return recordTitle(state, table, id) === id ? schema.labelSingular : `${schema.labelSingular} · ${id}`
}

/**
 * One line above the nav for the things the app knows and you cannot see: that a newer build is
 * waiting, that the data on screen came off this device rather than the network, or that there is
 * no network at all right now.
 *
 * Above the nav rather than under the header because it is device state, not page state — it is
 * true of every screen, and down here it is in reach of a thumb without pushing the page around.
 */
function StatusBar() {
  const { snapshot, updateReady, online, token, prefs } = useAppState()
  // Says what will happen to an edit, since that is the question being offline raises.
  const fate =
    token && prefs.autoSync
      ? "Edits are saved on this device and sync when you're back online."
      : 'Edits are queued as usual.'

  if (updateReady) {
    return (
      <div className="flex items-center justify-between gap-3 border-t border-line bg-accent-soft px-4 py-2 text-sm text-accent">
        <span>A newer version is ready.</span>
        <button type="button" onClick={applyUpdate} className="font-medium underline underline-offset-2">
          Reload
        </button>
      </div>
    )
  }

  if (snapshot?.source === 'cache') {
    return (
      <div className="border-t border-line bg-card px-4 py-2 text-sm text-muted">
        Offline — showing the copy saved on this device, {relativeTime(snapshot.fetchedAt)}. {fate}
      </div>
    )
  }

  if (!online) {
    return <div className="border-t border-line bg-card px-4 py-2 text-sm text-muted">Offline. {fate}</div>
  }

  return null
}

function Redirect({ to }: { to: string }) {
  useEffect(() => {
    window.location.replace(`#${to}`)
  }, [to])
  return <Spinner />
}

/**
 * The header badge. With automatic sync it is mostly a flicker of "Syncing…"; it stays put, and
 * turns amber, when a push failed for a reason waiting will not fix — that is the one failure
 * automatic sync must not let you miss.
 */
function SyncButton() {
  const { changes, syncing, syncError } = useAppState()
  if (changes.length === 0 && !syncing) return null
  const failed = !syncing && syncError !== null
  const tone = failed
    ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
    : 'bg-accent-soft text-accent'
  return (
    <Link to="/sync">
      <span className={`tap-target inline-flex items-center gap-2 rounded-xl px-3 text-sm font-medium ${tone}`}>
        {syncing ? 'Syncing…' : failed ? `${changes.length} unsynced · failed` : `${changes.length} unsynced`}
      </span>
    </Link>
  )
}

function BottomNav({ path }: { path: string }) {
  const state = useAppState()
  const tables = state.snapshot?.schemas.order ?? []

  const items = [
    ...tables
      .filter((table) => !state.snapshot?.schemas.tables[table]?.hideFromNav)
      .map((table) => ({
        to: `/${table}`,
        label: state.snapshot?.schemas.tables[table]?.label ?? table,
        section: table,
      })),
    { to: '/stats', label: 'Progress', section: 'stats' },
    { to: '/settings', label: 'Settings', section: 'settings' },
  ]

  const active = path.split('/').filter(Boolean)[0] ?? ''

  return (
    <nav className="border-t border-line bg-paper/95 pb-safe backdrop-blur">
      <ul className="mx-auto flex max-w-2xl">
        {items.map((item) => (
          <li
            key={item.to}
            className="flex-1"
            // Tapping the tab you are already on goes back to the top, the way a phone's own apps do -
            // the one way back up a list that now keeps its scroll position.
            onClickCapture={() => {
              if (path === item.to) window.scrollTo({ top: 0, behavior: 'smooth' })
            }}
          >
            <Link
              to={item.to}
              current={active === item.section}
              className={`tap-target flex h-14 flex-col items-center justify-center gap-0.5 text-xs font-medium transition ${
                active === item.section ? 'text-accent' : 'text-muted'
              }`}
            >
              <span
                className={`h-1 w-6 rounded-full transition ${
                  active === item.section ? 'bg-accent' : 'bg-transparent'
                }`}
              />
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}
