import type { CsvRow, CsvTable } from '../csv'
import { findRow, nextId } from '../csv'
import type { SchemaSet, TableSchema } from '../schema'
import {
  checkConnection,
  clearToken as clearStoredToken,
  DEFAULT_CONFIG,
  loadConfig,
  loadToken,
  readSnapshot,
  saveConfig,
  saveToken as saveStoredToken,
} from '../github'
import type { ConnectionCheck, RepoConfig, Snapshot } from '../github'
import { DEFAULT_PREFS, loadPrefs, savePrefs } from '../prefs'
import type { Prefs } from '../prefs'
import type { ProjectDoc, ProjectValue } from '../project'
import { applyChanges, applyProjectChanges } from './merge'
import {
  appendChange,
  clearQueue,
  deleteChange,
  isQueueDurable,
  loadQueue,
  projectChange,
  queueDelete,
  queueRowEdits,
  saveQueue,
  upsertChange,
  withdrawDelete,
} from './queue'
import type { Change, DeleteReceipt } from './queue'
import { clearSnapshot, loadSnapshot, saveSnapshot } from './snapshotCache'
import { renumberChanges } from './renumber'
import { lastSyncFrom, loadLastSync, saveLastSync, syncChanges } from './sync'
import type { LastSync, SyncResult } from './sync'
import { autoSyncBlocker, autoSyncDelay, isWorthReporting } from './autoSync'
import type { AutoSyncTrigger } from './autoSync'
import { foregroundRefreshBlocker } from './refresh'
import { requestPersistence, storagePersistence } from './persistence'
import { getPhoto, referencedPhotoKeys, sweepPhotos } from './photos'
import type { StoragePersistence } from './persistence'

/**
 * Whether the app can be, or already is, installed to the home screen. `manual` is a browser that
 * offers no install prompt the page can trigger — Safari, where it is Share → Add to Home Screen —
 * so the app can only describe the steps.
 */
export type InstallState = 'installed' | 'available' | 'manual'

export interface AppState {
  phase: 'loading' | 'ready' | 'error'
  snapshot: Snapshot | null
  /** Base data with the queue replayed on top. What every screen renders. */
  data: Record<string, CsvTable>
  /** `project.json` with the queue replayed on top — the project-level counterpart of `data`. */
  project: ProjectDoc
  changes: Change[]
  /**
   * False once a queue write has failed, i.e. unsynced edits are memory-only for this session.
   * Surfaced rather than swallowed: local-first is a promise that edits survive a refresh.
   */
  queueDurable: boolean
  error: string | null
  /**
   * What the browser thinks about connectivity. It reports whether there is a network interface,
   * not whether GitHub is reachable — true on a captive portal, true on a plane's wifi with no
   * uplink — so it drives hints and a reconnect re-read, never a decision about whether to try.
   */
  online: boolean
  /** A newer build is installed and waiting; the app is running the previously cached one. */
  updateReady: boolean
  install: InstallState
  /** Whether the queue is safe from the browser clearing storage. Null until first checked. */
  storage: StoragePersistence | null
  syncing: boolean
  syncError: string | null
  lastSync: LastSync | null
  token: string | null
  config: RepoConfig
  prefs: Prefs
}

const initialState: AppState = {
  phase: 'loading',
  snapshot: null,
  data: {},
  project: {},
  changes: [],
  queueDurable: true,
  error: null,
  online: true,
  updateReady: false,
  install: 'manual',
  storage: null,
  syncing: false,
  syncError: null,
  lastSync: null,
  token: null,
  config: DEFAULT_CONFIG,
  prefs: DEFAULT_PREFS,
}

type Listener = () => void

/**
 * A tiny observable store, read by React through `useSyncExternalStore`.
 *
 * Deliberately not a state library: the whole app has one dataset, one queue and one sync
 * operation, and keeping that in plain TypeScript means the interesting logic stays testable
 * without rendering anything.
 */
class AppStore {
  private state: AppState = initialState
  private listeners = new Set<Listener>()
  private loadTicket = 0
  private autoSyncTimer: ReturnType<typeof setTimeout> | undefined
  private persistenceAsked = false

  getState = (): AppState => this.state

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private set(patch: Partial<AppState>): void {
    const next: AppState = { ...this.state, ...patch }
    // Keep the read model in step with its two inputs.
    if ((patch.snapshot !== undefined || patch.changes !== undefined) && next.snapshot) {
      next.data = applyChanges(next.snapshot.tables, next.snapshot.schemas, next.changes)
      next.project = applyProjectChanges(next.snapshot.project, next.changes)
    }
    this.state = next
    for (const listener of this.listeners) listener()
  }

  async init(): Promise<void> {
    this.set({
      token: loadToken(),
      config: loadConfig(),
      prefs: loadPrefs(),
      lastSync: loadLastSync(),
      changes: await loadQueue(),
    })
    void storagePersistence().then((storage) => this.set({ storage }))
    await this.reload()
    this.sweepPhotos()
    // Edits left from a session that ended offline go up as soon as the app is open again.
    this.autoSync('start')
  }

  /**
   * Drop stored photo bytes nothing points at any more (see `sweepPhotos` in `photos.ts`). Once per
   * start, after the data is in: without data there is nothing to say what is still wanted, in
   * which case nothing is swept. Once is enough - what one session leaves behind, the next collects.
   */
  private sweepPhotos(): void {
    const { snapshot, data, changes } = this.state
    if (!snapshot) return
    void sweepPhotos(referencedPhotoKeys(snapshot.schemas, data, changes))
  }

  /**
   * Re-read the data — at commit `at` when the caller already knows it, else the branch head.
   *
   * `quiet` is for a read nobody asked for (see `refresh.ts`): if it fails, whatever is on screen
   * stays exactly as it was. Without it a failed read falls back to the saved copy and says so,
   * which is right when you pressed a button and wrong when all you did was switch back to the tab
   * in a tunnel — a good snapshot would be swapped for an "offline copy" of the same data.
   */
  async reload(at?: string, options: { quiet?: boolean } = {}): Promise<void> {
    const ticket = ++this.loadTicket
    const config = this.state.config
    this.set({ phase: 'loading', error: null })
    try {
      const snapshot = await readSnapshot(config, this.state.token, undefined, at)
      if (ticket !== this.loadTicket) return
      this.set({ snapshot, phase: 'ready', error: null })
      // Fire-and-forget: keeping the offline copy fresh must never be able to fail a load.
      void saveSnapshot(config, snapshot)
    } catch (error) {
      if (ticket !== this.loadTicket) return
      if (options.quiet && this.state.snapshot) {
        this.set({ phase: 'ready' })
        return
      }
      const message = error instanceof Error ? error.message : 'Could not load data.'

      // Every read path needs the network, so with no signal there is nothing to render and the
      // queued edits you made on the train become invisible. Falling back to the last dataset read
      // on this device keeps every screen working, marked `cache` so the staleness is visible
      // rather than implied. Replaying the queue on top is safe: a sync re-reads the repo fresh
      // before it commits, so these bytes never reach GitHub.
      const cached = await loadSnapshot(config)
      if (ticket !== this.loadTicket) return
      if (cached) {
        this.set({ snapshot: cached, phase: 'ready', error: null })
        return
      }
      this.set({ phase: 'error', error: message })
    }
  }

  /**
   * Re-read when the device comes back, and push anything queued.
   *
   * The `online` re-read is guarded to the cases that are actually waiting on the network, because
   * `online` fires on any interface change and a needless reload throws away a perfectly good
   * snapshot mid-scroll. The push is `autoSync`'s decision, and does nothing if you turned it off.
   *
   * Visibility is watched as well as connectivity because `online` is not a reliable signal on a
   * phone: an app frozen in the background misses it, and leaving the app is the last moment a
   * pending edit can go up before the OS suspends it.
   *
   * Coming back to the foreground also re-reads, once what is on screen is old enough to have been
   * overtaken by another device (`foregroundRefreshBlocker`). The push is asked first: if it runs,
   * the store is syncing by the time the re-read is considered, and a sync ends with its own read.
   */
  watchConnectivity(): () => void {
    if (typeof window === 'undefined') return () => {}

    const onOnline = (): void => {
      this.set({ online: true })
      if (this.state.snapshot?.source === 'cache' || this.state.phase === 'error') {
        void this.reload()
      }
      this.autoSync('online')
    }
    const onOffline = (): void => this.set({ online: false })
    const onVisibility = (): void => {
      const hidden = document.visibilityState === 'hidden'
      this.autoSync(hidden ? 'hidden' : 'visible')
      if (!hidden && foregroundRefreshBlocker(this.state, Date.now()) === null) {
        void this.reload(undefined, { quiet: true })
      }
    }

    this.set({ online: navigator.onLine })
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      document.removeEventListener('visibilitychange', onVisibility)
      clearTimeout(this.autoSyncTimer)
    }
  }

  setUpdateReady(): void {
    this.set({ updateReady: true })
  }

  setInstall(install: InstallState): void {
    this.set({ install })
  }

  /** Forget the offline copy and read again, for when you want to be sure of what you are seeing. */
  async refreshFromGitHub(): Promise<void> {
    await clearSnapshot(this.state.config)
    await this.reload()
  }

  // Config and auth

  async setToken(token: string): Promise<void> {
    saveStoredToken(token)
    this.set({ token: token.trim() })
    await this.reload()
  }

  async signOut(): Promise<void> {
    clearStoredToken()
    this.set({ token: null })
    await this.reload()
  }

  async setConfig(config: RepoConfig): Promise<void> {
    saveConfig(config)
    this.set({ config })
    await this.reload()
  }

  setPrefs(prefs: Prefs): void {
    const enabling = prefs.autoSync && !this.state.prefs.autoSync
    savePrefs(prefs)
    this.set({ prefs })
    if (enabling) this.autoSync('online')
  }

  testConnection(): Promise<ConnectionCheck> {
    if (!this.state.token) {
      return Promise.resolve({ ok: false, message: 'No token saved yet.' })
    }
    return checkConnection(this.state.config, this.state.token)
  }

  // Reading

  get schemas(): SchemaSet | null {
    return this.state.snapshot?.schemas ?? null
  }

  schema(table: string): TableSchema | null {
    return this.state.snapshot?.schemas.tables[table] ?? null
  }

  table(name: string): CsvTable | null {
    return this.state.data[name] ?? null
  }

  row(table: string, id: string): CsvRow | null {
    const schema = this.schema(table)
    const data = this.table(table)
    if (!schema || !data) return null
    return findRow(data, schema.idField, id) ?? null
  }

  /** Next free id for a new record, e.g. S006. */
  nextIdFor(table: string): string {
    const schema = this.schema(table)
    const data = this.table(table)
    if (!schema || !data) return ''
    return nextId(data, schema.idField, schema.idPrefix, schema.idPadding)
  }

  // Writing

  /**
   * Queue an edit, recording only fields whose value actually changed.
   *
   * Diffing here rather than storing the whole row is what makes concurrent edits to different
   * fields of the same square merge instead of fighting.
   */
  async save(table: string, id: string, values: CsvRow): Promise<void> {
    const schema = this.schema(table)
    if (!schema) throw new Error(`Unknown table: ${table}`)

    const current = this.row(table, id)
    const diff: CsvRow = {}
    for (const [key, value] of Object.entries(values)) {
      if ((current?.[key] ?? '') !== value) diff[key] = value
    }
    if (current && Object.keys(diff).length === 0) return

    diff[schema.idField] = id
    await this.enqueue(upsertChange(table, id, diff, current === null))
  }

  /**
   * Queue edits to several existing rows as one step - what a list's bulk edit calls with the
   * writes `planBulkEdit` worked out. Each row still gets its own field-level operation
   * (`queueRowEdits`); what is one step is the *write to the queue*. Every row's operation is
   * persisted together or none is, where a loop over `save` could be cut off half way by a closing
   * tab and leave a batch half applied with nothing on screen to say which half.
   *
   * Returns how many rows had something to write.
   */
  async saveMany(table: string, edits: readonly { id: string; values: CsvRow }[]): Promise<number> {
    const schema = this.schema(table)
    if (!schema) throw new Error(`Unknown table: ${table}`)

    const { changes, written } = queueRowEdits(this.state.changes, table, schema.idField, edits, (id) =>
      this.row(table, id),
    )
    if (written > 0) await this.replaceQueue(changes)
    return written
  }

  /**
   * Queue an edit to `project.json`, recording only keys whose value actually changed — the same
   * diff-before-enqueue as `save`, so it merges with an edit to another key made elsewhere.
   */
  async saveProject(values: Record<string, ProjectValue>): Promise<void> {
    const diff: Record<string, ProjectValue> = {}
    for (const [key, value] of Object.entries(values)) {
      const current = this.state.project[key]
      if (value === null ? current !== undefined : current !== value) diff[key] = value
    }
    if (Object.keys(diff).length === 0) return
    await this.enqueue(projectChange(diff))
  }

  /** Queue a delete. The receipt is what `undoRemove` needs to take it back. */
  async remove(table: string, id: string): Promise<DeleteReceipt> {
    const { changes, receipt } = queueDelete(this.state.changes, deleteChange(table, id))
    await this.replaceQueue(changes)
    return receipt
  }

  /**
   * Take a queued delete back, restoring any pending edits it had superseded. False when that is no
   * longer possible: the delete has already been pushed, or a push is in flight and may be carrying
   * it - withdrawing it then would leave the restored edits to replay against a row the repo has
   * just lost. See ADR 0040.
   */
  async undoRemove(receipt: DeleteReceipt): Promise<boolean> {
    if (this.state.syncing) return false
    const changes = withdrawDelete(this.state.changes, receipt)
    if (!changes) return false
    await this.replaceQueue(changes)
    return true
  }

  private async enqueue(change: Change): Promise<void> {
    await this.replaceQueue(appendChange(this.state.changes, change))
  }

  private async replaceQueue(changes: Change[]): Promise<void> {
    await saveQueue(changes)
    this.set({ changes, queueDurable: isQueueDurable() })
    this.protectStorage()
    this.autoSync('edit')
  }

  /** Once per session, on the first edit: the first moment there is something that exists only here. */
  private protectStorage(): void {
    if (this.persistenceAsked || this.state.storage === 'persistent') return
    this.persistenceAsked = true
    void requestPersistence().then((storage) => this.set({ storage }))
  }

  async discardChange(changeId: string): Promise<void> {
    const changes = this.state.changes.filter((c) => c.id !== changeId)
    await saveQueue(changes)
    this.set({ changes })
  }

  async discardAll(): Promise<void> {
    await clearQueue()
    this.set({ changes: [] })
  }

  // Syncing

  /**
   * Push the queue without being asked, if `autoSyncBlocker` allows it.
   *
   * Every trigger resets one timer, so a run of edits is a run of resets and one push at the end —
   * a commit per burst rather than per keystroke. A trigger with no delay replaces a pending timer
   * rather than adding a second push.
   */
  private autoSync(trigger: AutoSyncTrigger): void {
    clearTimeout(this.autoSyncTimer)
    this.autoSyncTimer = undefined
    if (autoSyncBlocker(this.state)) return

    const run = (): void => {
      this.autoSyncTimer = undefined
      // Re-checked at fire time: the queue may have been synced by hand or emptied meanwhile.
      if (autoSyncBlocker(this.state)) return
      void this.sync({ auto: true })
    }
    const delay = autoSyncDelay(trigger)
    if (delay === 0) run()
    else this.autoSyncTimer = setTimeout(run, delay)
  }

  async sync(options: { auto?: boolean } = {}): Promise<SyncResult | null> {
    const { token, config, changes } = this.state
    if (!token) {
      this.set({ syncError: 'Add a GitHub token in Settings before syncing.' })
      return null
    }
    if (changes.length === 0 || this.state.syncing) return null
    // A manual sync supersedes a scheduled one rather than racing it.
    clearTimeout(this.autoSyncTimer)
    this.autoSyncTimer = undefined

    this.set({ syncing: true, syncError: null })
    try {
      const result = await syncChanges(config, token, changes, { photos: getPhoto })

      // Only drop the changes we actually sent. Anything queued while the request was in flight
      // stays put rather than being silently thrown away.
      const sent = new Set(changes.map((c) => c.id))
      // An edit made in flight to a record the push just renumbered was made to that record, not to
      // whichever one holds its old id in the repo, so it follows the record.
      const schemas = this.state.snapshot?.schemas
      const unsent = this.state.changes.filter((c) => !sent.has(c.id))
      const remaining = schemas ? renumberChanges(unsent, schemas, result.renumbered) : unsent
      await saveQueue(remaining)

      const lastSync = lastSyncFrom(result, Date.now())
      saveLastSync(lastSync)
      this.set({ changes: remaining, syncing: false, lastSync })
      // Edits made while the push was in flight scheduled a timer that found the store busy and
      // stood down; this is their push.
      if (remaining.length > 0) this.autoSync('after-sync')
      // Read the commit the push just made, by sha, rather than asking which commit is newest: the
      // answer is already in hand, and asking again is how a cached answer once rolled the screen
      // back to the data from before the push. `sha` is the unchanged head when nothing was written.
      await this.reload(result.sha || undefined)
      return result
    } catch (error) {
      // An automatic push that could not reach GitHub leaves no error behind: the device is offline,
      // the queue says what is waiting, and the next trigger tries again. See `isWorthReporting`.
      const report = !options.auto || isWorthReporting(error)
      const message = error instanceof Error ? error.message : 'Sync failed.'
      this.set({ syncing: false, syncError: report ? message : this.state.syncError })
      return null
    }
  }
}

export const appStore = new AppStore()
