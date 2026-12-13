import crypto from 'node:crypto'
import path from 'node:path'
import {
  IMDB_PATTERN,
  MAX_TMDB_ID,
  TMDB_NUM_PATTERN,
  type MediaKind,
  type ProwlarrPublicSettings,
  type TorrentResult,
  type TrackerResult,
} from '../types/media'
import { CoalescingTTLCache } from './cache'
import { getServerConfig } from './env'
import { readBoundedBytes, readBoundedJSON } from './security'
import { readJSONFile, withFileLock, writeJSONAtomic } from './storage'

const PROWLARR_TIMEOUT_MS = 55_000
const PROWLARR_RESULT_LIMIT = 100
const PROWLARR_DOWNLOAD_PATH = /^\/(?:api\/v1\/indexer\/)?[0-9]+\/download$/
const MAX_TORRENT_SIZE = 8 << 20

export interface ProwlarrSettings {
  url: string
  api_key: string
}

interface StoredDownload {
  path: string
  link: string
  file: string
  expiresAt: number
}

interface ProwlarrRelease {
  title?: string
  indexer?: string
  size?: number
  seeders?: number | null
  leechers?: number | null
  age?: number | null
  grabs?: number | null
  protocol?: string
  categories?: Array<{ name?: string } | string | number>
  guid?: string
  GUID?: string
  indexerId?: number
  indexerID?: number
  infoUrl?: string
  infoURL?: string
  commentUrl?: string
  commentURL?: string
  magnetUrl?: string
  magnetURL?: string
  downloadUrl?: string
  downloadURL?: string
}

export class ProwlarrError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message)
    this.name = 'ProwlarrError'
  }
}

export type FetchLike = typeof fetch

export function safeProwlarrUrl(raw: string | undefined, apiKey: string): URL | null {
  if (!raw) return null
  try {
    const target = new URL(raw)
    if (target.username || target.password) return null
    if (
      apiKey &&
      (raw.includes(apiKey) ||
        target.pathname.includes(apiKey) ||
        target.hash.includes(apiKey))
    ) {
      return null
    }
    for (const [key, value] of target.searchParams.entries()) {
      if (key.toLowerCase() === 'apikey') return null
      if (apiKey && value.includes(apiKey)) return null
    }
    return target
  } catch {
    return null
  }
}

export function trackerPageUrl(raw: string | undefined, apiKey: string): string {
  const target = safeProwlarrUrl(raw, apiKey)
  if (target && (target.protocol === 'http:' || target.protocol === 'https:') && target.hostname) {
    return target.toString()
  }
  return ''
}

export function torrentLink(raw: string | undefined, apiKey: string): string {
  const target = safeProwlarrUrl(raw, apiKey)
  if (!target) return ''
  if (target.protocol === 'magnet:') {
    const hash = target.searchParams.get('xt') || ''
    if (hash.startsWith('urn:btih:') || hash.startsWith('urn:btmh:')) {
      return target.toString()
    }
    return ''
  }
  if ((target.protocol === 'http:' || target.protocol === 'https:') && target.hostname) {
    return target.toString()
  }
  return ''
}

export function validProwlarrId(provider: string, value: string): boolean {
  let clean = value
  if (provider === 'imdb') {
    if (!IMDB_PATTERN.test(clean)) return false
    clean = clean.slice(2)
  }
  if (!TMDB_NUM_PATTERN.test(clean)) return false
  const id = Number(clean)
  return Number.isInteger(id) && id > 0 && id <= MAX_TMDB_ID
}

export interface ProwlarrQueryItem {
  term: string
  mode: 'search' | 'movie' | 'tvsearch'
}

export function buildTrackerQueries(
  kind: MediaKind,
  term: string,
  params: {
    match?: 'title'
    imdb?: string
    tmdb?: string
    tvdb?: string
    alternate?: string
  } = {},
): ProwlarrQueryItem[] | null {
  if (params.match === 'title') {
    return [{ term, mode: 'search' }]
  }
  const mode: 'movie' | 'tvsearch' = kind === 'tv' ? 'tvsearch' : 'movie'
  const idQuery = (provider: string, value: string): ProwlarrQueryItem => ({
    term: `{${provider}id:${value}}`,
    mode,
  })

  const lower = term.toLowerCase()
  const colonIdx = lower.indexOf(':')
  let provider = colonIdx >= 0 ? lower.slice(0, colonIdx) : lower
  let value = colonIdx >= 0 ? lower.slice(colonIdx + 1) : ''
  let prefixed = colonIdx >= 0

  if (!prefixed && IMDB_PATTERN.test(provider)) {
    value = provider
    provider = 'imdb'
    prefixed = true
  }

  if (prefixed && (provider === 'imdb' || provider === 'tmdb' || provider === 'tvdb')) {
    value = value.trim()
    if (provider === 'imdb' && TMDB_NUM_PATTERN.test(value)) {
      value = `tt${value}`
    }
    if (!validProwlarrId(provider, value) || (provider === 'tvdb' && kind !== 'tv')) {
      return null
    }
    return [idQuery(provider, value)]
  }

  const queries: ProwlarrQueryItem[] = []
  const ids: Array<['imdb' | 'tmdb' | 'tvdb', string | undefined]> = [
    ['imdb', params.imdb],
    ['tmdb', params.tmdb],
    ['tvdb', params.tvdb],
  ]
  for (const [idProvider, idValue] of ids) {
    if (
      idValue &&
      validProwlarrId(idProvider, idValue) &&
      (idProvider !== 'tvdb' || kind === 'tv')
    ) {
      queries.push(idQuery(idProvider, idValue))
    }
  }
  queries.push({ term, mode: 'search' })
  const alternate = (params.alternate || '').trim()
  if (
    alternate &&
    Array.from(alternate).length <= 256 &&
    alternate.toLowerCase() !== term.toLowerCase()
  ) {
    queries.push({ term: alternate, mode: 'search' })
  }
  return queries
}

export type DownloadResolution =
  | { kind: 'torrent'; data: Uint8Array }
  | { kind: 'magnet'; url: string }
  | { kind: 'redirect'; url: string }

export class ProwlarrService {
  private loaded = false
  private settings: ProwlarrSettings = { url: '', api_key: '' }
  private readonly downloads = new Map<string, StoredDownload>()
  private readonly searchCache = new CoalescingTTLCache<TrackerResult[]>(100)

  constructor(
    private readonly filePath: string,
    private readonly fetchFn: FetchLike = fetch,
  ) {}

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return
    const saved = await readJSONFile<Partial<ProwlarrSettings>>(this.filePath, {})
    this.settings = {
      url: typeof saved.url === 'string' ? saved.url.trim().replace(/\/+$/, '') : '',
      api_key: typeof saved.api_key === 'string' ? saved.api_key.trim() : '',
    }
    this.loaded = true
  }

  async snapshot(): Promise<ProwlarrSettings> {
    return withFileLock(this.filePath, async () => {
      await this.ensureLoaded()
      return { ...this.settings }
    })
  }

  private async request(
    settings: ProwlarrSettings,
    endpointPath: string,
    query: Record<string, string> = {},
    options: {
      timeoutMs?: number
      redirect?: RequestRedirect
      signal?: AbortSignal
    } = {},
  ): Promise<Response> {
    const endpoint = new URL(`${settings.url}${endpointPath}`)
    for (const [k, v] of Object.entries(query)) {
      endpoint.searchParams.set(k, v)
    }

    const timeoutMs = options.timeoutMs ?? PROWLARR_TIMEOUT_MS
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const onAbort = () => controller.abort()
    options.signal?.addEventListener('abort', onAbort, { once: true })

    try {
      return await this.fetchFn(endpoint.toString(), {
        method: 'GET',
        headers: {
          'X-Api-Key': settings.api_key,
          Accept: 'application/json',
        },
        redirect: options.redirect ?? 'follow',
        signal: controller.signal,
      })
    } finally {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
    }
  }

  private async fetchJSON<T>(
    settings: ProwlarrSettings,
    endpointPath: string,
    query: Record<string, string> = {},
    timeoutMs = PROWLARR_TIMEOUT_MS,
    signal?: AbortSignal,
  ): Promise<T> {
    let response: Response
    try {
      response = await this.request(settings, endpointPath, query, {
        timeoutMs,
        redirect: 'follow',
        signal,
      })
    } catch (err) {
      const reason = err instanceof Error ? err.name : 'network_error'
      console.error(`[prowlarr] request failed (${endpointPath}): ${reason}`)
      throw new ProwlarrError(
        reason === 'AbortError'
          ? 'Prowlarr timed out while querying indexers. Try again or narrow the query.'
          : 'Could not reach Prowlarr. Check its URL and container network.',
        502,
      )
    }
    if (response.status === 401 || response.status === 403) {
      throw new ProwlarrError(
        'Prowlarr rejected the API key. Check the connection settings.',
        502,
      )
    }
    if (response.status !== 200) {
      console.error(`[prowlarr] HTTP ${response.status} from ${endpointPath}`)
      throw new ProwlarrError(
        `Prowlarr returned HTTP ${response.status}. Check its URL and indexer status.`,
        502,
      )
    }
    try {
      return await readBoundedJSON<T>(response, 16 << 20)
    } catch {
      console.error(`[prowlarr] invalid JSON body from ${endpointPath}`)
      throw new ProwlarrError(
        'Could not read Prowlarr response. Check its URL and try again.',
        502,
      )
    }
  }

  async getPublicSettings(signal?: AbortSignal): Promise<ProwlarrPublicSettings> {
    const settings = await this.snapshot()
    let online = false
    if (settings.api_key && settings.url) {
      try {
        const status = await this.fetchJSON<{ appName?: string }>(
          settings,
          '/api/v1/system/status',
          {},
          4000,
          signal,
        )
        online = (status.appName || '').toLowerCase() === 'prowlarr'
      } catch {
        online = false
      }
    }
    return {
      url: settings.url,
      online,
      connected: Boolean(settings.api_key && settings.url),
    }
  }

  async saveSettings(
    input: { url: string; api_key?: string },
    signal?: AbortSignal,
  ): Promise<ProwlarrPublicSettings> {
    const trimmedUrl = input.url.trim()
    let parsed: URL
    try {
      parsed = new URL(trimmedUrl)
    } catch {
      throw new ProwlarrError(
        'Enter the Prowlarr base URL, such as http://prowlarr:9696.',
        400,
      )
    }

    if (
      !parsed.hostname ||
      (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash ||
      trimmedUrl.includes('?')
    ) {
      throw new ProwlarrError(
        'Enter the Prowlarr base URL, such as http://prowlarr:9696.',
        400,
      )
    }

    const normalizedUrl = parsed.toString().replace(/\/+$/, '')
    let apiKey = (input.api_key || '').trim()
    const current = await this.snapshot()
    if (!apiKey && current.url === normalizedUrl) {
      apiKey = current.api_key
    }
    if (!apiKey || /[\s\r\n\t]/.test(apiKey)) {
      throw new ProwlarrError('Enter the API key from Prowlarr’s General settings.', 400)
    }

    const candidate: ProwlarrSettings = { url: normalizedUrl, api_key: apiKey }
    const status = await this.fetchJSON<{ appName?: string }>(
      candidate,
      '/api/v1/system/status',
      {},
      10_000,
      signal,
    )
    if ((status.appName || '').toLowerCase() !== 'prowlarr') {
      throw new ProwlarrError(
        'The server at this URL did not identify itself as Prowlarr.',
        502,
      )
    }

    await withFileLock(this.filePath, async () => {
      await writeJSONAtomic(this.filePath, candidate)
      this.settings = candidate
      this.loaded = true
      this.downloads.clear()
      this.searchCache.clear()
    })

    return {
      url: candidate.url,
      online: true,
      connected: true,
    }
  }

  private registerDownloadUrl(
    release: ProwlarrRelease,
    settings: ProwlarrSettings,
    basePath: string,
    expiresAt: number,
    pendingDownloads: Map<string, StoredDownload>,
  ): string {
    const candidates = [
      release.magnetUrl ?? release.magnetURL,
      release.downloadUrl ?? release.downloadURL,
    ]
    for (const raw of candidates) {
      if (!raw) continue
      let resultUrl = ''
      try {
        const target = new URL(raw)
        const trimmedBasePath = basePath.replace(/\/+$/, '')
        const cleanPath =
          trimmedBasePath && target.pathname.startsWith(trimmedBasePath)
            ? target.pathname.slice(trimmedBasePath.length)
            : target.pathname
        const link = target.searchParams.get('link') || ''
        if (PROWLARR_DOWNLOAD_PATH.test(cleanPath) && link) {
          const token = crypto.randomBytes(24).toString('base64url')
          pendingDownloads.set(token, {
            path: cleanPath,
            link,
            file: target.searchParams.get('file') || '',
            expiresAt,
          })
          resultUrl = `/api/prowlarr/download/${token}`
        } else {
          resultUrl = torrentLink(raw, settings.api_key)
        }
      } catch {
        resultUrl = torrentLink(raw, settings.api_key)
      }
      if (resultUrl) return resultUrl
    }
    return ''
  }

  private commitDownloads(settings: ProwlarrSettings, pending: Map<string, StoredDownload>): void {
    const now = Date.now()
    for (const [key, item] of this.downloads.entries()) {
      if (now > item.expiresAt) this.downloads.delete(key)
    }
    if (this.downloads.size + pending.size > 2000) {
      this.downloads.clear()
    }
    if (this.settings.url === settings.url && this.settings.api_key === settings.api_key) {
      for (const [key, item] of pending.entries()) {
        this.downloads.set(key, item)
      }
    }
  }

  async searchTracker(
    params: {
      kind: MediaKind
      query: string
      match?: 'title'
      imdb?: string
      tmdb?: string
      tvdb?: string
      alternate?: string
    },
    signal?: AbortSignal,
  ): Promise<TrackerResult[]> {
    const settings = await this.snapshot()
    if (!settings.api_key || !settings.url) {
      throw new ProwlarrError('Connect Prowlarr before searching.', 409)
    }
    const term = params.query.trim()
    if (!term || Array.from(term).length > 256) {
      throw new ProwlarrError('Enter a title or ID to search for (up to 256 characters).', 400)
    }

    const queries = buildTrackerQueries(params.kind, term, params)
    if (!queries) {
      throw new ProwlarrError(
        'Enter a valid IMDb, TMDB, or TVDB ID. TVDB searches require a show.',
        400,
      )
    }

    const cacheKey = JSON.stringify({ url: settings.url, kind: params.kind, queries })
    return this.searchCache.getOrLoad(cacheKey, 30_000, async () => {
      const category = params.kind === 'tv' ? '5000' : '2000'
      const outcomes = await Promise.allSettled(
        queries.map((q) =>
          this.fetchJSON<ProwlarrRelease[]>(
            settings,
            '/api/v1/search',
            { query: q.term, type: q.mode, categories: category },
            PROWLARR_TIMEOUT_MS,
            signal,
          ),
        ),
      )

      const current = await this.snapshot()
      if (current.url !== settings.url || current.api_key !== settings.api_key) {
        throw new ProwlarrError('The Prowlarr connection changed. Search again.', 409)
      }

      const results: TrackerResult[] = []
      const seen = new Map<string, number>()
      const basePath = new URL(settings.url).pathname
      const expiresAt = Date.now() + 30 * 60 * 1000
      const pendingDownloads = new Map<string, StoredDownload>()
      let failedCount = 0
      let firstError: unknown = null

      for (const outcome of outcomes) {
        if (outcome.status === 'rejected') {
          failedCount += 1
          if (!firstError) firstError = outcome.reason
          continue
        }
        const list = Array.isArray(outcome.value) ? outcome.value : []
        for (const release of list) {
          const proto = (release.protocol || '').toLowerCase()
          if (!release.title || (proto !== 'torrent' && proto !== 'usenet')) {
            continue
          }
          const infoUrl = release.infoUrl ?? release.infoURL
          const commentUrl = release.commentUrl ?? release.commentURL
          let trackerUrl = trackerPageUrl(infoUrl, settings.api_key)
          if (!trackerUrl) {
            trackerUrl = trackerPageUrl(commentUrl, settings.api_key)
          }
          const downloadUrl =
            proto === 'torrent'
              ? this.registerDownloadUrl(release, settings, basePath, expiresAt, pendingDownloads)
              : ''

          const guid = release.guid ?? release.GUID ?? ''
          const indexerId = release.indexerId ?? release.indexerID ?? 0
          const dedupeKey = guid
            ? `${indexerId}|${release.indexer || ''}|${proto}|g:${guid}`
            : `${indexerId}|${release.indexer || ''}|${proto}|t:${release.title.toLowerCase()}|${release.size ?? 0}`

          const existingIndex = seen.get(dedupeKey)
          if (existingIndex !== undefined) {
            if (!results[existingIndex].tracker_url && trackerUrl) {
              results[existingIndex].tracker_url = trackerUrl
            }
            if (!results[existingIndex].download_url && downloadUrl) {
              results[existingIndex].download_url = downloadUrl
            }
            continue
          }

          if (results.length < PROWLARR_RESULT_LIMIT) {
            seen.set(dedupeKey, results.length)
            const categories = (release.categories ?? [])
              .map((c) => {
                if (typeof c === 'string') return { name: c }
                if (c && typeof c === 'object' && typeof c.name === 'string' && c.name) {
                  return { name: c.name }
                }
                return null
              })
              .filter((c): c is { name: string } => c !== null)

            results.push({
              title: release.title,
              indexer: release.indexer || '',
              size: typeof release.size === 'number' ? release.size : 0,
              seeders: typeof release.seeders === 'number' ? release.seeders : null,
              leechers: typeof release.leechers === 'number' ? release.leechers : null,
              age: typeof release.age === 'number' ? release.age : null,
              grabs: typeof release.grabs === 'number' ? release.grabs : null,
              protocol: proto,
              tracker_url: trackerUrl,
              ...(downloadUrl ? { download_url: downloadUrl } : {}),
              categories,
            })
          }
        }
      }

      if (results.length === 0 && failedCount > 0) {
        throw firstError instanceof ProwlarrError
          ? firstError
          : new ProwlarrError(
              'Could not reach Prowlarr or read its response. Check its URL and try again.',
              502,
            )
      }

      this.commitDownloads(settings, pendingDownloads)
      return results
    })
  }

  async searchTorrents(
    kind: MediaKind,
    query: string,
    signal?: AbortSignal,
  ): Promise<TorrentResult[]> {
    const settings = await this.snapshot()
    if (!settings.api_key || !settings.url) {
      throw new ProwlarrError('Connect Prowlarr before searching.', 409)
    }
    const term = query.trim()
    if (!term || Array.from(term).length > 256) {
      throw new ProwlarrError('Enter a title or ID to search for (up to 256 characters).', 400)
    }
    const category = kind === 'tv' ? '5000' : '2000'
    const releases = await this.fetchJSON<ProwlarrRelease[]>(
      settings,
      '/api/v1/search',
      { query: term, type: 'search', categories: category },
      PROWLARR_TIMEOUT_MS,
      signal,
    )

    const current = await this.snapshot()
    if (current.url !== settings.url || current.api_key !== settings.api_key) {
      throw new ProwlarrError('The Prowlarr connection changed. Search again.', 409)
    }

    const basePath = new URL(settings.url).pathname
    const expiresAt = Date.now() + 30 * 60 * 1000
    const pendingDownloads = new Map<string, StoredDownload>()
    const results: TorrentResult[] = []

    for (const release of releases ?? []) {
      if ((release.protocol || '').toLowerCase() !== 'torrent' || !release.title) continue
      const url = this.registerDownloadUrl(release, settings, basePath, expiresAt, pendingDownloads)
      if (!url) continue
      results.push({
        title: release.title,
        indexer: release.indexer || '',
        size: typeof release.size === 'number' ? release.size : 0,
        seeders: typeof release.seeders === 'number' ? release.seeders : null,
        url,
      })
      if (results.length === PROWLARR_RESULT_LIMIT) break
    }

    this.commitDownloads(settings, pendingDownloads)
    return results
  }

  async resolveDownload(token: string, signal?: AbortSignal): Promise<DownloadResolution> {
    const settings = await this.snapshot()
    const download = this.downloads.get(token)
    if (!download || Date.now() > download.expiresAt || !settings.api_key) {
      throw new ProwlarrError('This torrent link expired. Search again in Listarr.', 404)
    }

    let response: Response
    try {
      response = await this.request(
        settings,
        download.path,
        { link: download.link, file: download.file, apikey: settings.api_key },
        { timeoutMs: PROWLARR_TIMEOUT_MS, redirect: 'manual', signal },
      )
    } catch {
      throw new ProwlarrError('Could not open this torrent through Prowlarr.', 502)
    }

    if (response.status >= 300 && response.status < 400) {
      const target = torrentLink(response.headers.get('location') || '', settings.api_key)
      if (target) {
        return target.startsWith('magnet:')
          ? { kind: 'magnet', url: target }
          : { kind: 'redirect', url: target }
      }
    }

    if (response.status === 200) {
      try {
        const data = await readBoundedBytes(response, MAX_TORRENT_SIZE)
        const asText = new TextDecoder('utf-8', { fatal: false }).decode(data.subarray(0, 2048))
        if (asText.startsWith('magnet:')) {
          const fullText = new TextDecoder('utf-8').decode(data).trim()
          const target = torrentLink(fullText, settings.api_key)
          if (target) return { kind: 'magnet', url: target }
        }
        if (data.byteLength > 2 && data[0] === 0x64 && data[data.byteLength - 1] === 0x65) {
          return { kind: 'torrent', data }
        }
      } catch {
        // Fall through
      }
    }

    throw new ProwlarrError('Prowlarr did not return a torrent. Try another result.', 502)
  }
}

let defaultProwlarr: ProwlarrService | null = null

export function getProwlarrService(): ProwlarrService {
  if (!defaultProwlarr) {
    const { dataDir } = getServerConfig()
    defaultProwlarr = new ProwlarrService(path.join(dataDir, 'prowlarr.json'))
  }
  return defaultProwlarr
}

export function resetProwlarrServiceForTests() {
  defaultProwlarr = null
}
