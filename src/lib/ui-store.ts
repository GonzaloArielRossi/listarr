import { Store } from '@tanstack/store'
import type { Title } from '../types/media'

export type GridColumns = 4 | 5 | 6
export type WishlistViewMode = 'grid' | 'list'

export interface ConfirmDialogState {
  title: string
  detail: string
  confirmLabel: string
  onConfirm: () => void | Promise<void>
}

export interface ToastMessage {
  id: string
  message: string
  tone: 'success' | 'error' | 'info'
}

export interface UIState {
  tmdbLookupOpen: boolean
  tmdbLookupInitialQuery: string
  prowlarrSettingsOpen: boolean
  prowlarrPendingTitle: Title | null
  prowlarrSearchTitle: Title | null
  rssSettingsOpen: boolean
  usersModalOpen: boolean
  accountModalOpen: boolean
  confirmDialog: ConfirmDialogState | null
  wishlistColumns: GridColumns
  wishlistViewMode: WishlistViewMode
  releaseColumns: GridColumns
  toasts: ToastMessage[]
}

function readStoredPrefs(): Partial<Pick<UIState, 'wishlistColumns' | 'wishlistViewMode' | 'releaseColumns'>> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem('listarr.display')
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
    const cols = Number(parsed.columns)
    const relCols = Number(window.localStorage.getItem('listarr.releaseColumns'))
    return {
      wishlistColumns: cols === 4 || cols === 5 || cols === 6 ? cols : 6,
      wishlistViewMode: parsed.viewMode === 'list' ? 'list' : 'grid',
      releaseColumns: relCols === 4 || relCols === 5 || relCols === 6 ? relCols : 6,
    }
  } catch {
    return {}
  }
}

export const uiStore = new Store<UIState>({
  tmdbLookupOpen: false,
  tmdbLookupInitialQuery: '',
  prowlarrSettingsOpen: false,
  prowlarrPendingTitle: null,
  prowlarrSearchTitle: null,
  rssSettingsOpen: false,
  usersModalOpen: false,
  accountModalOpen: false,
  confirmDialog: null,
  wishlistColumns: 6,
  wishlistViewMode: 'grid',
  releaseColumns: 6,
  toasts: [],
})

let hydrated = false
export function hydrateDisplayPreferences() {
  if (hydrated || typeof window === 'undefined') return
  hydrated = true
  const prefs = readStoredPrefs()
  if (prefs.wishlistColumns) {
    document.documentElement.dataset.wlCols = String(prefs.wishlistColumns)
  }
  if (prefs.releaseColumns) {
    document.documentElement.dataset.relCols = String(prefs.releaseColumns)
  }
  uiStore.setState((prev) => ({ ...prev, ...prefs }))
}

export function setWishlistDisplay(patch: {
  wishlistColumns?: GridColumns
  wishlistViewMode?: WishlistViewMode
}) {
  uiStore.setState((prev) => {
    const next = { ...prev, ...patch }
    if (typeof window !== 'undefined') {
      document.documentElement.dataset.wlCols = String(next.wishlistColumns)
      try {
        window.localStorage.setItem(
          'listarr.display',
          JSON.stringify({
            columns: String(next.wishlistColumns),
            viewMode: next.wishlistViewMode,
          }),
        )
      } catch {
        // Ignore storage quota errors
      }
    }
    return next
  })
}

export function setReleaseColumns(columns: GridColumns) {
  uiStore.setState((prev) => ({ ...prev, releaseColumns: columns }))
  if (typeof window !== 'undefined') {
    document.documentElement.dataset.relCols = String(columns)
    try {
      window.localStorage.setItem('listarr.releaseColumns', String(columns))
    } catch {
      // Ignore storage quota errors
    }
  }
}

export function openTmdbLookup(initialQuery = '') {
  uiStore.setState((prev) => ({
    ...prev,
    tmdbLookupOpen: true,
    tmdbLookupInitialQuery: initialQuery,
  }))
}

export function closeTmdbLookup() {
  uiStore.setState((prev) => ({
    ...prev,
    tmdbLookupOpen: false,
  }))
}

export function openProwlarrSettings(pendingTitle: Title | null = null) {
  uiStore.setState((prev) => ({
    ...prev,
    prowlarrSettingsOpen: true,
    prowlarrPendingTitle: pendingTitle,
  }))
}

export function closeProwlarrSettings() {
  uiStore.setState((prev) => ({
    ...prev,
    prowlarrSettingsOpen: false,
    prowlarrPendingTitle: null,
  }))
}

export function openProwlarrSearch(title: Title) {
  uiStore.setState((prev) => ({
    ...prev,
    prowlarrSearchTitle: title,
  }))
}

export function closeProwlarrSearch() {
  uiStore.setState((prev) => ({
    ...prev,
    prowlarrSearchTitle: null,
  }))
}

export function openRssSettings() {
  uiStore.setState((prev) => ({ ...prev, rssSettingsOpen: true }))
}

export function closeRssSettings() {
  uiStore.setState((prev) => ({ ...prev, rssSettingsOpen: false }))
}

export function openUsersModal() {
  uiStore.setState((prev) => ({ ...prev, usersModalOpen: true }))
}

export function closeUsersModal() {
  uiStore.setState((prev) => ({ ...prev, usersModalOpen: false }))
}

export function openAccountModal() {
  uiStore.setState((prev) => ({ ...prev, accountModalOpen: true }))
}

export function closeAccountModal() {
  uiStore.setState((prev) => ({ ...prev, accountModalOpen: false }))
}

export function openConfirmDialog(dialog: ConfirmDialogState) {
  uiStore.setState((prev) => ({ ...prev, confirmDialog: dialog }))
}

export function closeConfirmDialog() {
  uiStore.setState((prev) => ({ ...prev, confirmDialog: null }))
}

export function pushToast(message: string, tone: ToastMessage['tone'] = 'success') {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  uiStore.setState((prev) => ({
    ...prev,
    toasts: [...prev.toasts.slice(-2), { id, message, tone }],
  }))
  if (typeof window !== 'undefined') {
    window.setTimeout(() => {
      dismissToast(id)
    }, 3200)
  }
}

export function dismissToast(id: string) {
  uiStore.setState((prev) => ({
    ...prev,
    toasts: prev.toasts.filter((t) => t.id !== id),
  }))
}
