import crypto from 'node:crypto'
import path from 'node:path'
import { XMLParser } from 'fast-xml-parser'
import {
  TMDB_NUM_PATTERN,
  type MediaKind,
  type PublicRSSSource,
  type RSSRelease,
  type RSSReleasesResponse,
  type RSSTitleMetadata,
  type Title,
} from '../types/media'
import { CoalescingTTLCache, Semaphore } from './cache'
import { getServerConfig } from './env'
import { readBoundedBytes } from './security'
import { fetchPublicFeed, parseSafeHttpUrl, type SafeFetchResult } from './ssrf'
import { readJSONFile, withFileLock, writeJSONAtomic } from './storage'
import { getTMDBClient, TMDBClient, TMDBError } from './tmdb'

const RSS_INTERVAL_MS = 5 * 60 * 1000
const RSS_FAILURE_RETRY_MS = 30 * 1000
const MAX_RSS_SOURCES = 12
const MAX_FEED_BYTES = 6 << 20

export interface RSSSource {
  id: string
  name: string
  url: string
}

interface FeedState {
  source: RSSSource
  checkedAt: number
  failed: boolean
  items: RSSRelease[]
  inflight: Promise<void> | null
}

export class RSSError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message)
    this.name = 'RSSError'
  }
}

export type FeedFetcher = (
  url: string,
  options?: { signal?: AbortSignal; timeoutMs?: number; headers?: Record<string, string> },
) => Promise<SafeFetchResult>

const UNIT_FEED_PATH = /\/rss\/[0-9]+\.[a-z0-9_-]+\/?$/i
const UNIT_DOWNLOAD_PATH = /\/(?:torrent|torrents)\/download\/([0-9]+)(?:\.[a-z0-9_-]+)?\/?$/i
const UNIT_POST_PATH = /\/(?:torrent|torrents)\/[0-9]+\/?$/i
const PHP_DOWNLOAD_PATH = /^(.*)\/download\.php\/([0-9]+)\/[^/]+\/.+/i
const RSS_TMDB = /themoviedb\.org\/(movie|tv)\/([0-9]+)/i
const RSS_IMDB = /imdb\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?title\/(tt[0-9]+)/i
const RSS_IMDB_ID = /\btt[0-9]{7,}\b/gi
const RSS_DESCRIPTION_YEAR = /\baño:\s*(?:\[\/b\]\s*)?((?:19|20)[0-9]{2})\b/i
const RSS_POSTER_URL =
  /https?:\/\/image\.tmdb\.org\/t\/p\/(?:original|w[0-9]+)\/([a-z0-9_-]+\.(?:jpg|jpeg|png|webp))(?:[?#"'<\s]|$)/i
const RSS_TITLE_MARKER =
  /(?:^|[. _[(\-])((?:19|20)[0-9]{2}|s[0-9]{1,3}(?:e[0-9]{1,4})?|[0-9]{3,4}[pi]|web[ ._-]?(?:dl|rip)|bluray|remux)(?:[. _\])\-]|$)/i
const RSS_YEAR = /^(?:19|20)[0-9]{2}$/
const RSS_TV_MARKER = /(?:^|[. _[(\-])s[0-9]{1,3}(?:e[0-9]{1,4})?(?:[. _\])\-]|$)/i

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  processEntities: false, // Prevents XXE & Billion Laughs XML entity expansion attacks
  trimValues: false,
  parseTagValue: false,
  parseAttributeValue: false,
  isArray: (tagName) =>
    ['item', 'entry', 'link', 'category', 'media:content', 'torznab:attr', 'newznab:attr'].includes(
      tagName,
    ),
})

function decodeHtmlEntities(input: string): string {
  return input
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&apos;', "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec)
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : ''
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : ''
    })
}

function asArray<T>(value: T | T[] | undefined | null): T[] {
  if (value == null) return []
  return Array.isArray(value) ? value : [value]
}

function textOf(value: unknown): string {
  if (typeof value === 'string') return decodeHtmlEntities(value)
  if (typeof value === 'number') return String(value)
  if (value && typeof value === 'object' && '#text' in value) {
    return decodeHtmlEntities(String((value as { '#text'?: unknown })['#text'] ?? ''))
  }
  return ''
}

export function publicRSSSource(source: RSSSource): PublicRSSSource {
  let host = ''
  try {
    host = new URL(source.url).hostname
  } catch {
    host = ''
  }
  return { id: source.id, name: source.name, host }
}

function feedSecretIn(base: URL, post: URL): boolean {
  if (post.host.toLowerCase() === base.host.toLowerCase()) {
    if (post.pathname === base.pathname) return true
    const unitMatch = base.pathname.match(UNIT_FEED_PATH)
    if (unitMatch) {
      const trimmed = unitMatch[0].replace(/\/$/, '')
      const dotIdx = trimmed.indexOf('.')
      const secret = dotIdx >= 0 ? trimmed.slice(dotIdx + 1) : ''
      if (secret && post.pathname.includes(secret)) return true
    }
  }
  for (const value of base.searchParams.values()) {
    if (value.length >= 8 && post.toString().includes(value)) {
      return true
    }
  }
  return false
}

function releaseCategory(category: string): MediaKind | '' {
  const lower = category.toLowerCase()
  if (
    lower.includes('movie') ||
    lower.includes('film') ||
    (lower.startsWith('2') && lower.length === 4)
  ) {
    return 'movie'
  }
  if (
    lower.includes('tv') ||
    lower.includes('series') ||
    lower.includes('show') ||
    (lower.startsWith('5') && lower.length === 4)
  ) {
    return 'tv'
  }
  return ''
}

interface NormalizedEntry {
  title: string
  guid: string
  comments: string
  links: Array<{ text: string; href: string; rel: string; url: string }>
  enclosureUrl: string
  description: string
  summary: string
  content: string
  dateCandidates: string[]
  categories: Array<{ text: string; term: string }>
  thumbnails: string[]
  mediaUrls: string[]
  attrs: Array<{ name: string; value: string }>
}

function normalizeEntry(raw: Record<string, unknown>): NormalizedEntry {
  const links = asArray(raw.link).map((entry) => {
    if (typeof entry === 'string') {
      return { text: decodeHtmlEntities(entry), href: '', rel: '', url: '' }
    }
    const obj = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>
    return {
      text: textOf(obj),
      href: decodeHtmlEntities(String(obj['@_href'] ?? '')),
      rel: String(obj['@_rel'] ?? ''),
      url: decodeHtmlEntities(String(obj['@_url'] ?? '')),
    }
  })

  const enclosureRaw = asArray(raw.enclosure)[0] as Record<string, unknown> | undefined
  const enclosureUrl = decodeHtmlEntities(String(enclosureRaw?.['@_url'] ?? ''))

  const categories = asArray(raw.category).map((entry) => {
    if (typeof entry === 'string') {
      return { text: decodeHtmlEntities(entry), term: '' }
    }
    const obj = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>
    return {
      text: textOf(obj),
      term: decodeHtmlEntities(String(obj['@_term'] ?? '')),
    }
  })

  const thumbnails: string[] = []
  for (const key of ['media:thumbnail', 'thumbnail']) {
    for (const entry of asArray(raw[key])) {
      if (entry && typeof entry === 'object') {
        const obj = entry as Record<string, unknown>
        const candidate = decodeHtmlEntities(String(obj['@_url'] ?? obj['@_href'] ?? ''))
        if (candidate) thumbnails.push(candidate)
      }
    }
  }

  const mediaUrls: string[] = []
  for (const entry of asArray(raw['media:content'])) {
    if (entry && typeof entry === 'object') {
      const candidate = decodeHtmlEntities(
        String((entry as Record<string, unknown>)['@_url'] ?? ''),
      )
      if (candidate) mediaUrls.push(candidate)
    }
  }

  const attrs: Array<{ name: string; value: string }> = []
  for (const key of ['torznab:attr', 'newznab:attr', 'attr']) {
    for (const entry of asArray(raw[key])) {
      if (entry && typeof entry === 'object') {
        const obj = entry as Record<string, unknown>
        const name = String(obj['@_name'] ?? '')
        const value = decodeHtmlEntities(String(obj['@_value'] ?? ''))
        if (name) attrs.push({ name, value })
      }
    }
  }

  return {
    title: textOf(raw.title),
    guid: textOf(raw.guid) || textOf(raw.id),
    comments: textOf(raw.comments),
    links,
    enclosureUrl,
    description: textOf(raw.description),
    summary: textOf(raw.summary),
    content: [textOf(raw['content:encoded']), textOf(raw.content)].filter(Boolean).join(' '),
    dateCandidates: [
      textOf(raw.pubDate),
      textOf(raw.published),
      textOf(raw.updated),
      textOf(raw['dc:date']),
    ].filter(Boolean),
    categories,
    thumbnails,
    mediaUrls,
    attrs,
  }
}

function parseFeedTime(candidates: string[]): string | undefined {
  for (const raw of candidates) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    const ms = Date.parse(trimmed)
    if (Number.isFinite(ms)) {
      return new Date(ms).toISOString()
    }
  }
  return undefined
}

export function extractTrackerPostUrl(base: URL, entry: NormalizedEntry): string {
  const unitMatch = UNIT_FEED_PATH.exec(base.pathname)
  let downloadId = ''
  let phpPost = ''

  const refs: string[] = [entry.comments]
  const enclosures: string[] = [entry.enclosureUrl]

  for (const link of entry.links) {
    const ref = `${link.href}${link.text}`.trim()
    if (!ref) continue
    if (!link.rel || link.rel === 'alternate') {
      refs.push(ref)
    } else if (link.rel === 'enclosure') {
      enclosures.push(ref)
    }
  }

  const trimmedGuid = entry.guid.trim()
  if (trimmedGuid) {
    try {
      const guidUrl = new URL(trimmedGuid, base)
      if (trimmedGuid.startsWith('/') || /^https?:\/\//i.test(trimmedGuid)) {
        if (guidUrl.host || guidUrl.pathname.startsWith('/')) {
          refs.push(trimmedGuid)
        }
      }
    } catch {
      // Ignore non-URL GUIDs
    }
  }

  for (const rawRef of [...refs, ...enclosures]) {
    const ref = rawRef.trim()
    if (!ref || TMDB_NUM_PATTERN.test(ref)) continue

    let resolved: URL
    try {
      resolved = new URL(ref, base)
    } catch {
      continue
    }
    if (!parseSafeHttpUrl(resolved.toString())) continue

    const isPhpFeed = base.pathname.toLowerCase().endsWith('/rss.php')
    if (isPhpFeed && resolved.host.toLowerCase() === base.host.toLowerCase()) {
      const directory = base.pathname.slice(0, base.pathname.lastIndexOf('/'))
      const phpMatch = PHP_DOWNLOAD_PATH.exec(resolved.pathname)
      if (phpMatch && phpMatch[1] === directory) {
        const post = new URL(base.origin)
        post.pathname = `${phpMatch[1]}/details.php`
        post.search = `id=${phpMatch[2]}`
        phpPost = post.toString()
        continue
      }
    }

    if (enclosures.includes(ref)) continue

    const unitDownload = UNIT_DOWNLOAD_PATH.exec(resolved.pathname)
    if (unitDownload && resolved.host.toLowerCase() === base.host.toLowerCase()) {
      downloadId = unitDownload[1]
      continue
    }

    const lowerPath = resolved.pathname.toLowerCase()
    const q = resolved.searchParams
    if (
      (unitMatch && !UNIT_POST_PATH.test(resolved.pathname)) ||
      lowerPath.includes('download') ||
      lowerPath.endsWith('.torrent') ||
      q.has('download') ||
      q.has('passkey') ||
      q.has('rsskey') ||
      (q.get('action') || '').toLowerCase() === 'download'
    ) {
      continue
    }
    if (unitMatch && resolved.host.toLowerCase() !== base.host.toLowerCase()) {
      continue
    }

    // Keep only safe numeric post selectors, stripping all private feed credentials.
    const cleanParams = new URLSearchParams()
    for (const key of ['id', 'tid', 'torrent', 'torrentid', 'torrent_id', 'details']) {
      const val = q.get(key)
      if (val && TMDB_NUM_PATTERN.test(val)) {
        cleanParams.set(key, val)
      }
    }
    for (const key of ['action', 'do', 'page']) {
      const val = q.get(key)
      if (
        val &&
        ['details', 'view', 'torrent', 'torrent-details', 'torrent_details'].includes(
          val.toLowerCase(),
        )
      ) {
        cleanParams.set(key, val)
      }
    }
    resolved.search = cleanParams.toString()
    resolved.hash = ''

    if (feedSecretIn(base, resolved)) continue
    return resolved.toString()
  }

  if (unitMatch || downloadId) {
    const id = TMDB_NUM_PATTERN.test(trimmedGuid) ? trimmedGuid : downloadId
    if (id) {
      const prefix = unitMatch ? base.pathname.slice(0, unitMatch.index) : ''
      const post = new URL(base.origin)
      post.pathname = `${prefix}/torrents/${id}`
      return post.toString()
    }
  }

  return phpPost
}

export function parseReleaseFromEntry(
  base: URL,
  source: RSSSource,
  entry: NormalizedEntry,
): RSSRelease | null {
  const post = extractTrackerPostUrl(base, entry)
  const title = entry.title.trim()
  if (!post || !title) return null

  const id = crypto.createHash('sha256').update(post).digest('hex').slice(0, 32)
  const item: RSSRelease = {
    id,
    title,
    tracker: source.name,
    kind: '',
    category: '',
    url: post,
    published: parseFeedTime(entry.dateCandidates),
  }

  for (const cat of entry.categories) {
    const name = `${cat.text}${cat.term}`.trim()
    if (!item.category && name) item.category = name
    const detected = releaseCategory(name)
    if (detected) {
      item.kind = detected
      break
    }
  }

  const meta = `${entry.description} ${entry.summary} ${entry.content}`
  const tmdbMatch = RSS_TMDB.exec(meta)
  if (tmdbMatch) {
    item.kind = tmdbMatch[1].toLowerCase() as MediaKind
    item.tmdb_id = Number(tmdbMatch[2])
  }

  const descYear = RSS_DESCRIPTION_YEAR.exec(meta)
  if (descYear) {
    item.release_year = descYear[1]
  } else {
    const titleMarker = RSS_TITLE_MARKER.exec(item.title)
    if (titleMarker && RSS_YEAR.test(titleMarker[1])) {
      item.release_year = titleMarker[1]
    }
  }

  const imdbMatch = RSS_IMDB.exec(meta)
  if (imdbMatch) {
    item.imdb_id = imdbMatch[1].toLowerCase()
  } else {
    const allIds = meta.toLowerCase().match(RSS_IMDB_ID) ?? []
    if (allIds.length > 0) {
      const unique = new Set(allIds)
      if (unique.size === 1) {
        item.imdb_id = allIds[0]
      }
    }
  }

  for (const attr of entry.attrs) {
    switch (attr.name.toLowerCase()) {
      case 'tmdbid': {
        if (!item.tmdb_id) {
          const parsed = Number(attr.value)
          if (Number.isInteger(parsed) && parsed > 0) item.tmdb_id = parsed
        }
        break
      }
      case 'imdbid': {
        if (!item.imdb_id) {
          const clean = attr.value.toLowerCase().replace(/^tt/, '')
          const parsed = Number(clean)
          if (Number.isInteger(parsed) && parsed > 0) {
            item.imdb_id = `tt${String(parsed).padStart(7, '0')}`
          }
        }
        break
      }
      case 'category': {
        if (!item.kind) {
          item.kind = releaseCategory(attr.value)
        }
        break
      }
    }
  }

  for (const candidate of [...entry.thumbnails, ...entry.mediaUrls, meta]) {
    if (!candidate) continue
    const posterMatch = RSS_POSTER_URL.exec(candidate)
    if (posterMatch) {
      item.poster_path = `/${posterMatch[1]}`
      break
    }
  }

  if (!item.kind && !item.category) {
    if (RSS_TV_MARKER.test(item.title)) {
      item.kind = 'tv'
    } else {
      const marker = RSS_TITLE_MARKER.exec(item.title)
      if (marker && RSS_YEAR.test(marker[1])) {
        item.kind = 'movie'
      }
    }
  }

  return item
}

function decodeFeedBody(bytes: Uint8Array, contentType: string): string {
  const sniff = new TextDecoder('latin1').decode(bytes.subarray(0, 256))
  const xmlEncoding = sniff.match(/encoding=["']([^"']+)["']/i)?.[1]?.toLowerCase()
  const headerCharset = contentType.match(/charset=([^;\s]+)/i)?.[1]?.toLowerCase().replace(/["']/g, '')
  const charset = xmlEncoding || headerCharset || 'utf-8'

  if (['iso-8859-1', 'iso8859-1', 'latin1', 'latin-1', 'windows-1252'].includes(charset)) {
    return new TextDecoder('iso-8859-1').decode(bytes)
  }
  return new TextDecoder('utf-8').decode(bytes)
}

function releaseTitleMetadata(item: Title | undefined): RSSTitleMetadata {
  if (!item) return { poster_path: '', release_date: '' }
  const date = /^\d{4}-\d{2}-\d{2}$/.test(item.release_date || '') ? item.release_date : ''
  return {
    poster_path: item.poster_path || '',
    release_date: date,
    kind: item.media_type,
  }
}

export class RSSService {
  private loaded = false
  private feeds: FeedState[] = []
  private readonly titleMetadataCache = new CoalescingTTLCache<RSSTitleMetadata>(3000)
  private readonly metadataSemaphore = new Semaphore(6)

  constructor(
    private readonly filePath: string,
    private readonly tmdb: TMDBClient,
    private readonly fetchFeedFn: FeedFetcher = fetchPublicFeed,
  ) {}

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return
    const sources = await readJSONFile<RSSSource[]>(this.filePath, [])
    const valid: FeedState[] = []
    for (const source of Array.isArray(sources) ? sources : []) {
      if (!source || !parseSafeHttpUrl(source.url)) {
        throw new Error('Invalid saved RSS URL in rss.json')
      }
      valid.push({
        source,
        checkedAt: 0,
        failed: false,
        items: [],
        inflight: null,
      })
    }
    this.feeds = valid
    this.loaded = true
  }

  private async persistFeeds(next: FeedState[]): Promise<void> {
    const sources = next.map((f) => f.source)
    await writeJSONAtomic(this.filePath, sources)
    this.feeds = next
  }

  async listSources(): Promise<PublicRSSSource[]> {
    return withFileLock(this.filePath, async () => {
      await this.ensureLoaded()
      return this.feeds.map((f) => publicRSSSource(f.source))
    })
  }

  async fetchFeedItems(source: RSSSource, signal?: AbortSignal): Promise<RSSRelease[]> {
    const { response, finalUrl } = await this.fetchFeedFn(source.url, {
      signal,
      timeoutMs: 8000,
      headers: {
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*;q=0.1',
        'User-Agent': 'Listarr/2.0 (RSS reader)',
      },
    })
    if (response.status !== 200) {
      throw new Error(`Feed returned HTTP ${response.status}`)
    }

    const bytes = await readBoundedBytes(response, MAX_FEED_BYTES)
    const xmlText = decodeFeedBody(bytes, response.headers.get('content-type') || '')
    const parsed = xmlParser.parse(xmlText) as Record<string, unknown>

    let rawEntries: Array<Record<string, unknown>> = []
    if (parsed.rss && typeof parsed.rss === 'object') {
      const channel = (parsed.rss as { channel?: { item?: unknown } }).channel
      rawEntries = asArray(channel?.item) as Array<Record<string, unknown>>
    } else if (parsed['rdf:RDF'] && typeof parsed['rdf:RDF'] === 'object') {
      rawEntries = asArray(
        (parsed['rdf:RDF'] as { item?: unknown }).item,
      ) as Array<Record<string, unknown>>
    } else if (parsed.RDF && typeof parsed.RDF === 'object') {
      rawEntries = asArray(
        (parsed.RDF as { item?: unknown }).item,
      ) as Array<Record<string, unknown>>
    } else if (parsed.feed && typeof parsed.feed === 'object') {
      rawEntries = asArray(
        (parsed.feed as { entry?: unknown }).entry,
      ) as Array<Record<string, unknown>>
    } else {
      throw new Error('Unsupported feed format')
    }

    const items: RSSRelease[] = []
    for (const raw of rawEntries) {
      if (!raw || typeof raw !== 'object') continue
      const item = parseReleaseFromEntry(finalUrl, source, normalizeEntry(raw))
      if (item) items.push(item)
    }

    items.sort((a, b) => {
      const ta = a.published ? Date.parse(a.published) : 0
      const tb = b.published ? Date.parse(b.published) : 0
      return tb - ta
    })

    return items
  }

  async addSource(
    input: { name?: string; url: string },
    signal?: AbortSignal,
  ): Promise<PublicRSSSource> {
    const rawUrl = input.url.trim()
    const u = parseSafeHttpUrl(rawUrl)
    const name = (input.name || '').trim()
    if (!u || Buffer.byteLength(name, 'utf8') > 100) {
      throw new RSSError(
        'Enter a full RSS or Atom link and a tracker name up to 100 bytes.',
        400,
      )
    }
    // Preserve exact tracker query while cleaning escaped ampersands from pasted URLs
    const cleanSearch = u.search.replaceAll('\\&', '&').replaceAll('&amp;', '&')
    u.search = cleanSearch
    u.hash = ''

    const finalName = name || u.hostname
    const source: RSSSource = {
      id: crypto.randomBytes(16).toString('base64url'),
      name: finalName,
      url: u.toString(),
    }

    let items: RSSRelease[]
    try {
      items = await this.fetchFeedItems(source, signal)
    } catch {
      throw new RSSError(
        'Could not read this feed. Check the RSS link and its access key.',
        502,
      )
    }

    const state: FeedState = {
      source,
      checkedAt: Date.now(),
      failed: false,
      items,
      inflight: null,
    }

    await withFileLock(this.filePath, async () => {
      await this.ensureLoaded()
      if (this.feeds.some((f) => f.source.url === source.url)) {
        throw new RSSError('This feed is already configured.', 409)
      }
      if (this.feeds.length >= MAX_RSS_SOURCES) {
        throw new RSSError('You can configure up to 12 feeds.', 400)
      }
      await this.persistFeeds([...this.feeds, state])
    })

    return publicRSSSource(source)
  }

  async deleteSource(id: string): Promise<void> {
    await withFileLock(this.filePath, async () => {
      await this.ensureLoaded()
      const next = this.feeds.filter((f) => f.source.id !== id)
      if (next.length !== this.feeds.length) {
        await this.persistFeeds(next)
      }
    })
  }

  private async refreshFeed(feed: FeedState, signal?: AbortSignal): Promise<void> {
    const interval = feed.failed ? RSS_FAILURE_RETRY_MS : RSS_INTERVAL_MS
    if (Date.now() - feed.checkedAt < interval) return

    if (feed.inflight) {
      await feed.inflight
      return
    }

    feed.inflight = (async () => {
      try {
        const items = await this.fetchFeedItems(feed.source, signal)
        if (signal?.aborted) return
        feed.items = items
        feed.failed = false
        feed.checkedAt = Date.now()
      } catch {
        if (signal?.aborted) return
        feed.failed = true
        feed.checkedAt = Date.now()
      } finally {
        feed.inflight = null
      }
    })()

    await feed.inflight
  }

  async getReleases(signal?: AbortSignal): Promise<RSSReleasesResponse> {
    const snapshot = await withFileLock(this.filePath, async () => {
      await this.ensureLoaded()
      return [...this.feeds]
    })

    await Promise.all(snapshot.map((feed) => this.refreshFeed(feed, signal)))

    const latest = await withFileLock(this.filePath, async () => [...this.feeds])
    const sources: PublicRSSSource[] = []
    const failed: string[] = []
    const items: RSSRelease[] = []
    const seen = new Set<string>()

    for (const feed of latest) {
      sources.push(publicRSSSource(feed.source))
      if (feed.failed) failed.push(feed.source.name)
      for (const item of feed.items) {
        if (!seen.has(item.id)) {
          seen.add(item.id)
          items.push(item)
        }
      }
    }

    items.sort((a, b) => {
      const ta = a.published ? Date.parse(a.published) : 0
      const tb = b.published ? Date.parse(b.published) : 0
      return tb - ta
    })

    return { items, sources, failed }
  }

  /** Exposed for tests to simulate stale feed refresh behavior. */
  resetCheckedTimestampsForTests() {
    for (const feed of this.feeds) {
      feed.checkedAt = 0
    }
  }

  private findCachedRelease(id: string): RSSRelease | undefined {
    for (const feed of this.feeds) {
      const found = feed.items.find((item) => item.id === id)
      if (found) return found
    }
    return undefined
  }

  private async lookupReleaseTitle(
    item: RSSRelease,
    signal?: AbortSignal,
  ): Promise<RSSTitleMetadata> {
    if (item.tmdb_id && item.tmdb_id > 0 && (item.kind === 'movie' || item.kind === 'tv')) {
      try {
        const found = await this.tmdb.details(item.kind, item.tmdb_id, signal)
        return releaseTitleMetadata(found)
      } catch (err) {
        if (!(err instanceof TMDBError && err.statusCode === 404)) {
          throw err
        }
      }
    }

    if (item.imdb_id) {
      const found = await this.tmdb.search(item.imdb_id, 1, signal)
      if (found.titles.length === 1) {
        return releaseTitleMetadata(found.titles[0])
      }
      const candidates = found.titles.filter((t) => !item.kind || t.media_type === item.kind)
      if (candidates.length === 1) {
        return releaseTitleMetadata(candidates[0])
      }
    }

    let name = item.title
    let year = ''
    const marker = RSS_TITLE_MARKER.exec(name)
    if (marker && marker.index > 0) {
      if (RSS_YEAR.test(marker[1])) year = marker[1]
      name = name.slice(0, marker.index)
    }

    const normalize = (value: string) =>
      value
        .replace(/[._]/g, ' ')
        .trim()
        .replace(/\s+/g, ' ')
        .toLowerCase()

    name = normalize(name)
    if (!name) return { poster_path: '', release_date: '' }

    const found = await this.tmdb.search(`title:${name}`, 1, signal)
    let match: Title | undefined
    for (const candidate of found.titles) {
      if (
        (item.kind && candidate.media_type !== item.kind) ||
        (year && !candidate.release_date.startsWith(`${year}-`)) ||
        (name !== normalize(candidate.title) && name !== normalize(candidate.original_title))
      ) {
        continue
      }
      if (match && (match.id !== candidate.id || match.media_type !== candidate.media_type)) {
        return { poster_path: '', release_date: '' }
      }
      match = candidate
    }
    return releaseTitleMetadata(match)
  }

  async getReleasePoster(id: string, signal?: AbortSignal): Promise<RSSTitleMetadata> {
    await this.ensureLoaded()
    const item = this.findCachedRelease(id)
    if (!item) {
      throw new RSSError('This release is no longer in the feed.', 404)
    }
    if (!this.tmdb.hasApiKey()) {
      return { poster_path: item.poster_path || '', release_date: '' }
    }

    let cacheKey = item.id
    if (item.tmdb_id && item.tmdb_id > 0 && (item.kind === 'movie' || item.kind === 'tv')) {
      cacheKey = `${item.kind}/${item.tmdb_id}`
    } else if (item.imdb_id) {
      cacheKey = `${item.kind}/${item.imdb_id}`
    }

    const metadata = await this.titleMetadataCache.getOrLoad(
      cacheKey,
      24 * 60 * 60 * 1000,
      () =>
        this.metadataSemaphore.run(async () => {
          try {
            return await this.lookupReleaseTitle(item, signal)
          } catch {
            throw new RSSError('Title lookups are temporarily unavailable.', 502)
          }
        }),
    )

    return {
      ...metadata,
      poster_path: item.poster_path || metadata.poster_path,
    }
  }
}

let defaultRSS: RSSService | null = null

export function getRSSService(): RSSService {
  if (!defaultRSS) {
    const { dataDir } = getServerConfig()
    defaultRSS = new RSSService(path.join(dataDir, 'rss.json'), getTMDBClient())
  }
  return defaultRSS
}

export function resetRSSServiceForTests() {
  defaultRSS = null
}
