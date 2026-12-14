import { Component } from 'react'
import type { ErrorInfo, ReactNode } from 'react'
import { appStore, buildBackup } from '../core/store'
import { downloadText } from '../ui/download'

/**
 * What the page shows instead of nothing when rendering throws.
 *
 * React's answer to an uncaught render error is to unmount the whole root, which on this app means a
 * blank page with the background colour and no way to tell why. A phone has no console to look in,
 * and the edits that have not synced yet live in that phone's storage and nowhere else, so a blank
 * page is the worst possible failure: it hides the cause and the way to rescue the data at once.
 *
 * Used twice (ADR 0044). Around the screen, keyed by route in `App`, so a crash on one screen leaves
 * the nav working and moving to another screen starts that screen afresh. And around `App` itself in
 * `main.tsx`, as the last resort for a crash in the nav, the status bar or the app's own hooks.
 */
export class ErrorBoundary extends Component<{ children: ReactNode; whole?: boolean }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    // Still logged, so a desktop console shows the component stack the screen below leaves out.
    console.error('grannydb: a screen failed to render', error, info.componentStack)
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return <CrashNote error={error} whole={this.props.whole ?? false} />
  }
}

/**
 * Deliberately plain: no store hooks, no shared components beyond markup and class names. It renders
 * because something else did not, so it must lean on as little of the rest of the app as it can.
 */
function CrashNote({ error, whole }: { error: Error; whole: boolean }) {
  // Read once, not subscribed: by the time this shows, the store holds whatever it managed to load.
  const state = appStore.getState()
  const snapshot = state.snapshot
  const pending = state.changes.length

  const onBackup = () => {
    if (!snapshot) return
    const backup = buildBackup({
      config: state.config,
      commit: snapshot.commit,
      schemas: snapshot.schemas,
      data: state.data,
      project: state.project,
      changes: state.changes,
      exportedAt: new Date(),
    })
    const stamp = new Date().toISOString().slice(0, 10)
    downloadText(`${state.config.repo}-backup-${stamp}.json`, `${JSON.stringify(backup, null, 2)}\n`, 'application/json')
  }

  const button =
    'tap-target inline-flex items-center justify-center rounded-xl border border-line bg-card px-4 text-sm font-medium'

  return (
    <main className="flex-1 space-y-4 px-4 pt-6">
      <h1 className="text-lg font-semibold">{whole ? 'grannydb could not start' : 'This screen could not be shown'}</h1>
      <p className="text-sm text-muted">
        {whole
          ? 'Something in the app failed while drawing the page.'
          : 'Something failed while drawing this screen. The other screens below may still work.'}{' '}
        {pending > 0
          ? `Your ${pending} unsynced edit${pending === 1 ? ' is' : 's are'} still saved on this device.`
          : null}
      </p>
      <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-800 dark:bg-red-950/40 dark:text-red-200">
        {`${error.name}: ${error.message}`}
      </pre>
      <p className="text-sm text-muted">The message above is what to report when asking for a fix.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={() => window.location.reload()}>
          Reload
        </button>
        {snapshot ? (
          <button type="button" className={button} onClick={onBackup}>
            Download backup
          </button>
        ) : null}
      </div>
    </main>
  )
}
