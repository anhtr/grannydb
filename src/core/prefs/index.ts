/** One sort key and direction, and its priority in a list's `sorts` array (earlier wins ties). */
export interface SortRule {
  key: string
  dir: 'asc' | 'desc'
}

/** One table list's remembered search/filter/sort, keyed by table name in `Prefs.lists`. Each
 * filter's value is a set of selected options (OR'd together) rather than one — see `FilterPanel`
 * in `ui/RecordList.tsx` for which filters allow more than one selection. */
export interface ListPrefs {
  filters: Record<string, string[]>
  /** Applied in order — later rules only break ties left by earlier ones. */
  sorts: SortRule[]
}

/** Which palette to draw in. "system" follows the device's own light or dark setting. */
export type Theme = 'system' | 'light' | 'dark'

export const THEMES: readonly Theme[] = ['system', 'light', 'dark']

/**
 * Device-local app preferences that are not about where the data lives (that's `github/config.ts`)
 * or who can write it (that's `github/auth.ts`) — just how the app itself should behave. Facts about
 * the project (start date, target) are data, in `project.json` (see `core/project`), not here.
 */
export interface Prefs {
  /**
   * Each table list's filters and sort, remembered across sessions on this device so reopening a
   * list does not lose how it was last narrowed down. Never synced to the repo — this is about how
   * *this device* likes to look at the data, not the data itself.
   */
  lists: Record<string, ListPrefs>
  /**
   * Push the queue on its own whenever there is a connection (see `core/store/autoSync.ts`).
   * Per device rather than per project: whether a phone should commit behind your back is a
   * question about that phone, and a laptop you are hand-editing CSVs on may well want it off.
   */
  autoSync: boolean
  /**
   * Light, dark, or whatever the system says. Per device for the plainest reason there is: it is
   * about one screen and the room it is in.
   */
  theme: Theme
  /**
   * Whether the photo editor starts with colour correction on (see `core/image/levels.ts`). It is
   * a habit, not a fact about a photo: someone who shoots every square on the printed card wants
   * it on each time, and someone without the card never does. Remembered so that neither has to
   * say so again for every square.
   */
  correctColours: boolean
}

export const DEFAULT_PREFS: Prefs = { lists: {}, autoSync: true, theme: 'system', correctColours: false }

const STORAGE_KEY = 'grannydb.prefs'

export function loadPrefs(): Prefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_PREFS
    const parsed = JSON.parse(raw) as Partial<Prefs>
    // Picks known keys rather than spreading, so the retired `projectStartDate`/`squaresGoal` (now
    // in `project.json`) fall away on the next save instead of lingering in storage forever.
    return {
      lists: parsed.lists ?? DEFAULT_PREFS.lists,
      autoSync: typeof parsed.autoSync === 'boolean' ? parsed.autoSync : DEFAULT_PREFS.autoSync,
      // Checked against the list, not just for being a string: a value written by a later build
      // with a theme this one does not have should read as the default, not reach the stylesheet.
      theme: THEMES.includes(parsed.theme as Theme) ? (parsed.theme as Theme) : DEFAULT_PREFS.theme,
      correctColours:
        typeof parsed.correctColours === 'boolean' ? parsed.correctColours : DEFAULT_PREFS.correctColours,
    }
  } catch {
    return DEFAULT_PREFS
  }
}

export function savePrefs(prefs: Prefs): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs))
}
