import { useId, useState } from 'react'
import { appStore, AUTO_SYNC_IDLE_MS, buildBackup, getPhoto, pendingPhotoPaths, tableCsv } from '../../core/store'
import { commitUrl, DEFAULT_CONFIG, fileUrl, repoUrl } from '../../core/github'
import type { ConnectionCheck, RepoConfig } from '../../core/github'
import { deviceTimeZone } from '../../core/date'
import { THEMES } from '../../core/prefs'
import type { Theme } from '../../core/prefs'
import { PROJECT_KEYS } from '../../core/project'
import type { ProjectInfo } from '../../core/project'
import { useAppState, useCanEdit, useProject, useToday } from '../../app/hooks'
import { promptInstall } from '../../app/install'
import { Button, Card, Link, inputClass } from '../../ui/components'
import { downloadText } from '../../ui/download'
import { relativeTime } from '../../ui/time'
import { notify } from '../../ui/toast'

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="px-1 text-sm font-medium text-muted">{title}</h2>
      <Card className="divide-y divide-line overflow-hidden">{children}</Card>
    </section>
  )
}

function Field({
  label,
  value,
  onChange,
  type = 'text',
  hint,
  disabled = false,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  type?: string
  hint?: string
  disabled?: boolean
}) {
  const id = useId()
  return (
    <div className="px-4 py-3">
      <label htmlFor={id} className="block text-sm font-medium text-muted">
        {label}
      </label>
      <input
        id={id}
        type={type}
        className={`${inputClass} mt-1.5`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
      />
      {hint ? <p className="mt-1 text-xs text-muted">{hint}</p> : null}
    </div>
  )
}

/** Blank, or a whole number of squares. Anything else is not saveable. */
function parseTarget(input: string): number | null | undefined {
  const trimmed = input.trim()
  if (trimmed === '') return null
  const parsed = Number(trimmed)
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined
}

/**
 * Every IANA zone this browser knows, with the saved one kept in the list even if it doesn't — so a
 * zone saved on another device never silently reads as "device time zone" here. Older browsers
 * without `Intl.supportedValuesOf` get just the device's zone and the saved one.
 */
function timeZoneOptions(saved: string): string[] {
  const known = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [deviceTimeZone()]
  return saved && !known.includes(saved) ? [saved, ...known] : known
}

function TimeZoneField({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled: boolean }) {
  const id = useId()
  return (
    <div className="px-4 py-3">
      <label htmlFor={id} className="block text-sm font-medium text-muted">
        Time zone
      </label>
      <select id={id} className={`${inputClass} mt-1.5`} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
        <option value="">Device's own ({deviceTimeZone().replace(/_/g, ' ')})</option>
        {timeZoneOptions(value).map((zone) => (
          <option key={zone} value={zone}>
            {zone.replace(/_/g, ' ')}
          </option>
        ))}
      </select>
      <p className="mt-1 text-xs text-muted">
        Which time zone decides what day it is: the date a new square gets, and where today begins and ends on the
        Progress screen. Set it so every device agrees, even one still on another zone while you travel.
      </p>
    </div>
  )
}

/**
 * Start date, targets and time zone, edited in place but stored in `project.json`: Save queues a `set`
 * operation like any record edit, so the change shows up everywhere straight away and reaches the
 * repo — and every other device — on the next sync. Remounted (via `key`) whenever the stored values
 * change, so the inputs pick up a fresh load or a synced edit instead of holding stale text.
 */
function ProjectSection({ project }: { project: ProjectInfo }) {
  const canEdit = useCanEdit()
  const [startDate, setStartDate] = useState(project.startDate)
  const [targetInput, setTargetInput] = useState(project.targetSquares > 0 ? String(project.targetSquares) : '')
  const [targetDate, setTargetDate] = useState(project.targetDate)
  const [timeZone, setTimeZone] = useState(project.timeZone)
  const target = parseTarget(targetInput)
  const dirty =
    startDate !== project.startDate ||
    (target ?? 0) !== project.targetSquares ||
    targetDate !== project.targetDate ||
    timeZone !== project.timeZone
  // The build's data check refuses this pair (`validateProject`), so the form does not queue it.
  const endsBeforeItStarts = startDate !== '' && targetDate !== '' && targetDate < startDate

  return (
    <Section title="Project">
      <Field
        label="Start date"
        type="date"
        value={startDate}
        onChange={setStartDate}
        disabled={!canEdit}
        hint="When you started the blanket. The Progress screen's pace and charts count from here, so weeks before you began don't dilute them."
      />
      <Field
        label="Target squares"
        type="number"
        value={targetInput}
        onChange={setTargetInput}
        disabled={!canEdit}
        hint={`How many squares finish the blanket, shown as "X / target" on Progress. Leave blank for no target.`}
      />
      <Field
        label="Target date"
        type="date"
        value={targetDate}
        onChange={setTargetDate}
        disabled={!canEdit}
        hint="When you want the last square finished. With a target number of squares too, Progress shows the pace that takes. Leave blank for no deadline."
      />
      <TimeZoneField value={timeZone} onChange={setTimeZone} disabled={!canEdit} />
      <div className="space-y-2 px-4 py-3">
        {endsBeforeItStarts ? (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            The target date is before the start date.
          </p>
        ) : null}
        {canEdit ? (
          <Button
            variant="primary"
            disabled={!dirty || target === undefined || endsBeforeItStarts}
            onClick={() =>
              void appStore
                .saveProject({
                  [PROJECT_KEYS.startDate]: startDate === '' ? null : startDate,
                  [PROJECT_KEYS.targetSquares]: target ?? null,
                  [PROJECT_KEYS.targetDate]: targetDate === '' ? null : targetDate,
                  [PROJECT_KEYS.timeZone]: timeZone === '' ? null : timeZone,
                })
                .then(() => notify('Saved project settings'))
            }
          >
            Save
          </Button>
        ) : null}
        <p className="text-xs text-muted">
          {canEdit ? (
            <>
              Stored in <span className="font-mono">project.json</span> with the rest of the data, so every device
              sees the same values. Saving queues a change —{' '}
              <Link to="/sync" className="underline underline-offset-2">
                sync
              </Link>{' '}
              to push it.
            </>
          ) : (
            <>
              Stored in <span className="font-mono">project.json</span> with the rest of the data. Add a GitHub token
              above to edit.
            </>
          )}
        </p>
      </div>
    </Section>
  )
}

export function SettingsPage() {
  const state = useAppState()
  const project = useProject()
  const [token, setToken] = useState('')
  const [config, setConfig] = useState<RepoConfig>(state.config)
  const [check, setCheck] = useState<ConnectionCheck | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmForget, setConfirmForget] = useState(false)
  const [confirmMove, setConfirmMove] = useState(false)
  const pending = state.changes.length
  const pendingEdits = `${pending} unsynced edit${pending === 1 ? '' : 's'}`

  const configDirty = JSON.stringify(config) !== JSON.stringify(state.config)

  const onSaveToken = async () => {
    if (token.trim() === '') return
    setBusy(true)
    try {
      await appStore.setToken(token)
      setToken('')
      setCheck(await appStore.testConnection())
    } finally {
      setBusy(false)
    }
  }

  const onTest = async () => {
    setBusy(true)
    try {
      setCheck(await appStore.testConnection())
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-6 px-4 pb-24">
      <Section title="GitHub access">
        {state.token ? (
          <div className="space-y-3 px-4 py-3">
            <p className="text-sm">
              A token is saved on this device. Edits are enabled.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void onTest()} disabled={busy}>
                Test connection
              </Button>
              {confirmForget ? (
                <>
                  <Button variant="ghost" onClick={() => setConfirmForget(false)}>
                    Keep
                  </Button>
                  <Button
                    variant="danger"
                    onClick={() => {
                      setConfirmForget(false)
                      setCheck(null)
                      void appStore.signOut()
                    }}
                  >
                    Really forget
                  </Button>
                </>
              ) : (
                <Button variant="danger" onClick={() => setConfirmForget(true)}>
                  Forget token
                </Button>
              )}
            </div>
            {confirmForget ? (
              <p className="text-sm text-amber-700 dark:text-amber-400" role="status">
                This device goes back to read-only until a token is pasted in again.
                {pending > 0
                  ? ` Your ${pendingEdits} stay${pending === 1 ? 's' : ''} on this device, but cannot be pushed until then.`
                  : ''}
              </p>
            ) : null}
          </div>
        ) : (
          <form
            className="space-y-3 px-4 py-3"
            onSubmit={(e) => {
              e.preventDefault()
              void onSaveToken()
            }}
          >
            <p className="text-sm text-muted">
              Paste a fine-grained personal access token scoped to this repo with{' '}
              <strong className="text-ink">Contents: read and write</strong>. It is stored in this
              browser only and sent nowhere except api.github.com. You should only need to do this
              once per device.
            </p>
            <input
              type="password"
              aria-label="GitHub token"
              enterKeyHint="done"
              className={inputClass}
              placeholder="github_pat_…"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
            <Button type="submit" variant="primary" disabled={busy || !token.trim()}>
              Save token
            </Button>
          </form>
        )}

        {check ? (
          <p
            className={`px-4 py-3 text-sm ${
              check.ok && check.canWrite !== false
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {check.message}
            {check.login ? ` (as ${check.login})` : ''}
          </p>
        ) : null}
      </Section>

      <ProjectSection key={`${project.startDate}|${project.targetSquares}|${project.targetDate}|${project.timeZone}`} project={project} />

      <Section title="Data location">
        <Field label="Owner" value={config.owner} onChange={(v) => setConfig({ ...config, owner: v })} />
        <Field label="Repo" value={config.repo} onChange={(v) => setConfig({ ...config, repo: v })} />
        <Field label="Branch" value={config.branch} onChange={(v) => setConfig({ ...config, branch: v })} />
        <Field
          label="Data directory"
          value={config.dataDir}
          onChange={(v) => setConfig({ ...config, dataDir: v })}
          hint="Where the CSVs and schema/ live inside the repo. Change this to point at a separate data repo."
        />
        <div className="flex flex-wrap gap-2 px-4 py-3">
          <Button
            variant="primary"
            disabled={!configDirty || confirmMove}
            onClick={() => {
              // The queue is not tied to a location, so unsynced edits would follow the switch and be
              // pushed to the new repo or branch. That is sometimes wanted (trying a scratch branch)
              // and never something to do without being told.
              if (pending > 0) setConfirmMove(true)
              else void appStore.setConfig(config)
            }}
          >
            Save and reload
          </Button>
          <Button
            variant="ghost"
            onClick={() => {
              setConfirmMove(false)
              setConfig(DEFAULT_CONFIG)
            }}
          >
            Reset to defaults
          </Button>
        </div>
        {confirmMove && configDirty ? (
          <div className="space-y-3 px-4 py-3" role="alert">
            <p className="text-sm text-amber-700 dark:text-amber-400">
              You have {pendingEdits} made against{' '}
              <span className="font-mono">
                {state.config.owner}/{state.config.repo}
              </span>{' '}
              ({state.config.branch}). Pending edits are not tied to a location, so after switching they would be
              pushed to{' '}
              <span className="font-mono">
                {config.owner}/{config.repo}
              </span>{' '}
              ({config.branch}) instead.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Link to="/sync" className="tap-target inline-flex items-center rounded-xl border border-line bg-card px-4 text-sm font-medium hover:border-accent">
                Review and sync first
              </Link>
              <Button variant="ghost" onClick={() => setConfirmMove(false)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  setConfirmMove(false)
                  void appStore.setConfig(config)
                }}
              >
                Switch and take them along
              </Button>
            </div>
          </div>
        ) : null}
      </Section>

      <Section title="Status">
        <dl className="divide-y divide-line text-sm">
          <Row label="Read from">{describeSource(state.snapshot?.source)}</Row>
          <Row label="Data as of">
            {state.snapshot ? relativeTime(state.snapshot.fetchedAt) : '—'}
          </Row>
          <Row label="At commit">
            {state.snapshot?.commit ? (
              <a
                href={commitUrl(state.config, state.snapshot.commit)}
                target="_blank"
                rel="noreferrer noopener"
                className="font-mono underline underline-offset-2"
              >
                {state.snapshot.commit.slice(0, 7)}
              </a>
            ) : (
              '—'
            )}
          </Row>
          <Row label="Unsynced edits">{String(state.changes.length)}</Row>
          <Row label="Last sync">
            {state.lastSync ? (
              <a
                href={commitUrl(state.config, state.lastSync.sha)}
                target="_blank"
                rel="noreferrer noopener"
                className="underline underline-offset-2"
              >
                {new Date(state.lastSync.at).toLocaleString()}
              </a>
            ) : (
              'never'
            )}
          </Row>
          <Row label="Repository">
            <a
              href={repoUrl(state.config)}
              target="_blank"
              rel="noreferrer noopener"
              className="underline underline-offset-2"
            >
              {state.config.owner}/{state.config.repo}
            </a>
          </Row>
        </dl>
      </Section>

      <DeviceSection />

      <Section title="Local data">
        <div className="space-y-3 px-4 py-3">
          <p className="text-sm text-muted">
            Forgets the copy of the repo saved for offline use on this device and reads it again.
            Unsynced edits are kept.
          </p>
          <Button onClick={() => void appStore.refreshFromGitHub()}>Reload from GitHub</Button>
        </div>
        <ExportPanel />
      </Section>

      <AboutSection />
    </div>
  )
}

/**
 * Save what this device holds as files. The repo already keeps everything that has been synced;
 * the point of this is the edits that have not been, which live in this browser and nowhere else.
 * Everything is built from the store's current state, so it works offline and without a token.
 */
function ExportPanel() {
  const state = useAppState()
  const stamp = useToday()
  const { snapshot, changes, config } = state
  if (!snapshot) return null
  const pending = changes.length

  const onBackup = async () => {
    // Unsynced photos are the one thing here that is not already in the store's state.
    const photos: Record<string, Uint8Array> = {}
    for (const path of pendingPhotoPaths(snapshot.schemas, changes)) {
      const bytes = await getPhoto(path)
      if (bytes) photos[path] = bytes
    }
    const backup = buildBackup({
      config,
      commit: snapshot.commit,
      schemas: snapshot.schemas,
      data: state.data,
      project: state.project,
      changes,
      photos,
      exportedAt: new Date(),
    })
    const name = `${config.repo}-backup-${stamp}.json`
    downloadText(name, `${JSON.stringify(backup, null, 2)}\n`, 'application/json')
    notify(`Saved ${name}`)
  }

  const onTable = (table: string) => {
    const file = tableCsv(snapshot.schemas, state.data, table)
    if (!file) return
    // The path's last segment: `data/squares.csv` is saved as `squares.csv`.
    downloadText(file.path.slice(file.path.lastIndexOf('/') + 1), file.text, 'text/csv')
  }

  return (
    <div className="space-y-3 px-4 py-3">
      <p className="text-sm text-muted">
        Download the data as this device has it
        {pending > 0 ? `, including your ${pending} unsynced edit${pending === 1 ? '' : 's'}` : ''}. The backup is one
        file holding every table and the project settings; the CSVs open in a spreadsheet.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void onBackup()}>Download backup</Button>
        {snapshot.schemas.order.map((table) => (
          <Button key={table} variant="ghost" onClick={() => onTable(table)}>
            {table}.csv
          </Button>
        ))}
      </div>
    </div>
  )
}

/**
 * Which build this is. The link goes to the changelog in `DEFAULT_CONFIG`'s repo, not the one
 * Settings currently points at: the changelog belongs to the app's code, and "Data location" only
 * moves the data.
 */
function AboutSection() {
  return (
    <Section title="About">
      <dl className="text-sm">
        <Row label="Version">
          {__APP_VERSION__ ? `v${__APP_VERSION__}` : 'unknown'}
          {__APP_RELEASED__ ? <span className="text-muted"> · {__APP_RELEASED__}</span> : null}
        </Row>
      </dl>
      <p className="px-4 py-3 text-sm">
        <a
          href={fileUrl(DEFAULT_CONFIG, 'docs/CHANGELOG.md')}
          target="_blank"
          rel="noreferrer noopener"
          className="underline underline-offset-2"
        >
          What changed in each version
        </a>
      </p>
    </Section>
  )
}

const THEME_LABELS: Record<Theme, string> = { system: 'Match the device', light: 'Light', dark: 'Dark' }

/** How the app behaves on this device: installed or not, pushing on its own or not, safe or not. */
function DeviceSection() {
  const state = useAppState()
  const { prefs, install, storage } = state

  return (
    <Section title="This device">
      <div className="space-y-1 px-4 py-3" role="radiogroup" aria-labelledby="theme-label">
        <p id="theme-label" className="text-sm font-medium">
          Appearance
        </p>
        <div className="flex flex-wrap gap-x-5">
          {THEMES.map((theme) => (
            <label key={theme} className="tap-target flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="theme"
                className="size-5 accent-[var(--color-accent)]"
                checked={prefs.theme === theme}
                onChange={() => appStore.setPrefs({ ...prefs, theme })}
              />
              {THEME_LABELS[theme]}
            </label>
          ))}
        </div>
      </div>

      <div className="space-y-2 px-4 py-3">
        <label htmlFor="auto-sync" className="tap-target flex items-center gap-3">
          <input
            id="auto-sync"
            type="checkbox"
            className="size-5 accent-[var(--color-accent)]"
            checked={prefs.autoSync}
            onChange={(e) => appStore.setPrefs({ ...prefs, autoSync: e.target.checked })}
          />
          <span className="text-sm font-medium">Sync automatically</span>
        </label>
        <p className="text-xs text-muted">
          {prefs.autoSync
            ? `Edits are pushed ${AUTO_SYNC_IDLE_MS / 1000} seconds after the last one, when you leave the app, and as soon as a connection comes back. Turn this off to push only from the Pending changes screen.`
            : 'Edits wait on the Pending changes screen until you press Sync there.'}
        </p>
      </div>

      <div className="space-y-2 px-4 py-3">
        {install === 'installed' ? (
          <p className="text-sm">Installed. The app opens from the home screen with or without signal.</p>
        ) : install === 'available' ? (
          <>
            <p className="text-sm text-muted">
              Install the app so it opens from the home screen with no connection.
            </p>
            <Button variant="primary" onClick={() => void promptInstall()}>
              Install app
            </Button>
          </>
        ) : (
          <p className="text-sm text-muted">
            To open the app with no connection, add it to the home screen: on iPhone or iPad, Share →
            Add to Home Screen; elsewhere, Install from the browser menu. An installed app on iOS
            keeps its own storage, so paste the token again inside it.
          </p>
        )}
      </div>

      <dl className="text-sm">
        <Row label="Storage">{describeStorage(storage)}</Row>
      </dl>
    </Section>
  )
}

function describeStorage(storage: string | null): string {
  switch (storage) {
    case 'persistent':
      return 'kept — the browser will not clear it'
    case 'best-effort':
      return 'best effort — may be cleared if space runs low'
    case 'unsupported':
      return 'best effort'
    default:
      return '—'
  }
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <dt className="text-muted">{label}</dt>
      <dd className="truncate text-right">{children}</dd>
    </div>
  )
}

function describeSource(source: string | undefined): string {
  switch (source) {
    case 'api':
      return 'GitHub API (signed in)'
    case 'bundle':
      return 'published snapshot (read-only)'
    case 'raw':
      return 'raw.githubusercontent (read-only)'
    case 'cache':
      return 'saved copy on this device (offline)'
    default:
      return '—'
  }
}
