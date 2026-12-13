import {
  IMDB_PATTERN,
  TMDB_POSTER_PATTERN,
  type RSSRelease,
  type Title,
} from '../types/media'

const ORIGINAL_TITLE_LANGUAGES = new Set(['en', 'es', 'it', 'fr'])

let languageDisplayNames: Intl.DisplayNames | null = null
let regionDisplayNames: Intl.DisplayNames | null = null
let longDateFormatter: Intl.DateTimeFormat | null = null
let usdFormatter: Intl.NumberFormat | null = null
let sizeFormatter: Intl.NumberFormat | null = null
let countFormatter: Intl.NumberFormat | null = null

function getLanguageDisplayNames() {
  if (!languageDisplayNames) {
    languageDisplayNames = new Intl.DisplayNames(['en'], { type: 'language' })
  }
  return languageDisplayNames
}

function getRegionDisplayNames() {
  if (!regionDisplayNames) {
    regionDisplayNames = new Intl.DisplayNames(['en'], { type: 'region' })
  }
  return regionDisplayNames
}

export function languageName(code: string | undefined): string {
  if (!code || code === 'xx') return 'Unknown language'
  try {
    return getLanguageDisplayNames().of(code) || code
  } catch {
    return code
  }
}

export function regionName(code: string | undefined): string {
  if (!code || !/^[A-Z]{2}$/.test(code)) return code || ''
  try {
    return getRegionDisplayNames().of(code) || code
  } catch {
    return code
  }
}

export function languageKey(item: Pick<Title, 'original_language'>): string {
  return item.original_language || 'xx'
}

export function titleKey(item: Pick<Title, 'media_type' | 'id'>): string {
  return `${item.media_type}/${item.id}`
}

export function normalizeText(text: unknown): string {
  return String(text ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase()
}

export function displayTitle(
  item: Pick<Title, 'original_language' | 'original_title' | 'title'>,
): string {
  if (ORIGINAL_TITLE_LANGUAGES.has(item.original_language)) {
    return item.original_title || item.title
  }
  return item.title || item.original_title
}

export function alternateTitle(
  item: Pick<Title, 'original_language' | 'original_title' | 'title'>,
): string | undefined {
  const primary = displayTitle(item)
  return [item.original_title, item.title].find(
    (name) => name && name.trim().toLowerCase() !== primary.trim().toLowerCase(),
  )
}

export function releaseYear(date: string | undefined): string {
  const match = /^\d{4}/.exec(date || '')
  return match ? match[0] : ''
}

export function formatLongDate(value: string | undefined): string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return ''
  const date = new Date(`${value}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return ''
  if (!longDateFormatter) {
    longDateFormatter = new Intl.DateTimeFormat('en-US', {
      dateStyle: 'long',
      timeZone: 'UTC',
    })
  }
  return longDateFormatter.format(date)
}

export function formatUSD(amount: number | undefined): string {
  if (!amount || amount <= 0) return ''
  if (!usdFormatter) {
    usdFormatter = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 0,
    })
  }
  return usdFormatter.format(amount)
}

export function formatBytes(bytes: number | undefined): string {
  if (!bytes || bytes <= 0) return '—'
  if (!sizeFormatter) {
    sizeFormatter = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 })
  }
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB']
  const unit = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  return `${sizeFormatter.format(bytes / 1024 ** unit)} ${units[unit]}`
}

export function formatCount(value: number | null | undefined): string {
  if (value == null) return '—'
  if (!countFormatter) {
    countFormatter = new Intl.NumberFormat('en-US')
  }
  return countFormatter.format(value)
}

export function tmdbImageUrl(
  path: string | undefined | null,
  size: 'w92' | 'w185' | 'w342' | 'w500' | 'w780' | 'w1280',
): string | null {
  if (!path || !TMDB_POSTER_PATTERN.test(path)) return null
  return `https://image.tmdb.org/t/p/${size}${path}`
}

export function validImdbId(id: string | undefined): boolean {
  return Boolean(id && IMDB_PATTERN.test(id))
}

export function validCountries(codes: string[] | null | undefined): string[] {
  return (codes ?? []).filter((code) => /^[A-Z]{2}$/.test(code))
}

export function isUpcomingDate(date: string | undefined): boolean {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
  const today = new Date().toISOString().slice(0, 10)
  return date > today
}

export function localISODate(now = new Date()): string {
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function monthsAgoISODate(months: number, now = new Date()): string {
  const lastDay = new Date(now.getFullYear(), now.getMonth() - months + 1, 0)
  lastDay.setDate(Math.min(now.getDate(), lastDay.getDate()))
  return localISODate(lastDay)
}

export function matchesWishlist(release: RSSRelease, item: Title): boolean {
  if (release.imdb_id && item.imdb_id) return release.imdb_id === item.imdb_id
  if (release.kind && release.kind !== item.media_type) return false
  if (release.tmdb_id && release.kind) return release.tmdb_id === item.id
  const year = item.release_date?.slice(0, 4)
  if (!release.kind || !year || release.release_year !== year) return false
  const words = (value: string) =>
    normalizeText(value)
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
  const name = words(release.title).split(/\s+(?=(?:19|20)\d{2}\b|s\d{1,3}(?:e\d+)?\b)/i)[0]
  return [item.title, item.original_title].some((value) => value && words(value) === name)
}

export function formatRelativeAge(isoDate: string | undefined): string {
  if (!isoDate) return ''
  const ms = Date.parse(isoDate)
  if (!Number.isFinite(ms)) return ''
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000))
  if (diffSec < 60) return 'just now'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}h ago`
  const diffDay = Math.floor(diffHr / 24)
  if (diffDay < 30) return `${diffDay}d ago`
  return formatLongDate(isoDate.slice(0, 10))
}
