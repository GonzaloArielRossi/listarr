import type { DatabaseSync } from 'node:sqlite'
import type { MediaKind, StoredTitle, Title } from '../types/media'
import { getDatabase } from './db'

export function hasCompleteMetadata(item: Title): boolean {
  return (
    item.origin_country !== null &&
    item.origin_country !== undefined &&
    (item.media_type !== 'tv' || item.tvdb_id !== undefined)
  )
}

function rowToStoredTitle(row: Record<string, unknown>): StoredTitle {
  let countries: string[] | null = null
  if (typeof row.origin_country === 'string') {
    try {
      const parsed = JSON.parse(row.origin_country)
      if (Array.isArray(parsed)) countries = parsed.filter((c): c is string => typeof c === 'string')
    } catch {
      countries = []
    }
  }

  const item: StoredTitle = {
    id: Number(row.tmdb_id),
    media_type: row.media_type === 'tv' ? 'tv' : 'movie',
    title: String(row.title || ''),
    original_title: String(row.original_title || ''),
    release_date: String(row.release_date || ''),
    status: String(row.status || ''),
    original_language: String(row.original_language || ''),
    poster_path: String(row.poster_path || ''),
    origin_country: countries,
  }
  if (row.imdb_id && typeof row.imdb_id === 'string') item.imdb_id = row.imdb_id
  if (row.tvdb_id !== null && row.tvdb_id !== undefined) item.tvdb_id = Number(row.tvdb_id)
  if (Number(row.trashed) === 1) item.trashed = true
  return item
}

function stripStoredFields(item: StoredTitle): Title {
  const { trashed: _trashed, ...publicTitle } = item
  return publicTitle
}

export class LibraryStore {
  constructor(private readonly db: DatabaseSync) {}

  snapshot(userId: number): Title[] {
    const rows = this.db
      .prepare(
        `SELECT media_type, tmdb_id, title, original_title, release_date, status,
                original_language, poster_path, imdb_id, tvdb_id, origin_country, trashed
         FROM wishlist_items
         WHERE user_id = ? AND trashed = 0
         ORDER BY position ASC, created_at DESC`,
      )
      .all(userId) as Array<Record<string, unknown>>

    return rows.map((row) => stripStoredFields(rowToStoredTitle(row)))
  }

  find(userId: number, kind: MediaKind, id: number): StoredTitle | undefined {
    const row = this.db
      .prepare(
        `SELECT media_type, tmdb_id, title, original_title, release_date, status,
                original_language, poster_path, imdb_id, tvdb_id, origin_country, trashed
         FROM wishlist_items
         WHERE user_id = ? AND media_type = ? AND tmdb_id = ?`,
      )
      .get(userId, kind, id) as Record<string, unknown> | undefined

    return row ? rowToStoredTitle(row) : undefined
  }

  private minPosition(userId: number): number {
    const row = this.db
      .prepare('SELECT MIN(position) AS min_pos FROM wishlist_items WHERE user_id = ?')
      .get(userId) as { min_pos: number | null } | undefined
    return row?.min_pos === null || row?.min_pos === undefined ? 0 : Number(row.min_pos) - 1
  }

  fillMetadata(userId: number, details: Title): { title: Title; found: boolean } {
    const current = this.find(userId, details.media_type, details.id)
    if (!current) {
      return { title: details, found: false }
    }
    if (hasCompleteMetadata(current)) {
      return { title: stripStoredFields(current), found: true }
    }

    const originCountry = current.origin_country ?? details.origin_country ?? []
    const tvdbId = current.tvdb_id ?? details.tvdb_id ?? null
    const imdbId = current.imdb_id || details.imdb_id || ''
    const releaseDate = current.release_date || details.release_date || ''

    this.db
      .prepare(
        `UPDATE wishlist_items
         SET origin_country = ?, tvdb_id = ?, imdb_id = ?, release_date = ?
         WHERE user_id = ? AND media_type = ? AND tmdb_id = ?`,
      )
      .run(
        JSON.stringify(originCountry),
        tvdbId,
        imdbId,
        releaseDate,
        userId,
        details.media_type,
        details.id,
      )

    const updated = this.find(userId, details.media_type, details.id)!
    return { title: stripStoredFields(updated), found: true }
  }

  add(userId: number, item: Title): { title: Title; added: boolean } {
    const current = this.find(userId, item.media_type, item.id)
    if (current) {
      if (!current.trashed) {
        return { title: stripStoredFields(current), added: false }
      }
      const nextPos = this.minPosition(userId)
      this.db
        .prepare(
          `UPDATE wishlist_items SET trashed = 0, position = ?
           WHERE user_id = ? AND media_type = ? AND tmdb_id = ?`,
        )
        .run(nextPos, userId, item.media_type, item.id)
      return { title: stripStoredFields(current), added: true }
    }

    const nextPos = this.minPosition(userId)
    const now = new Date().toISOString()
    this.db
      .prepare(
        `INSERT INTO wishlist_items (
          user_id, media_type, tmdb_id, title, original_title, release_date,
          status, original_language, poster_path, imdb_id, tvdb_id,
          origin_country, trashed, position, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      )
      .run(
        userId,
        item.media_type,
        item.id,
        item.title || '',
        item.original_title || '',
        item.release_date || '',
        item.status || '',
        item.original_language || '',
        item.poster_path || '',
        item.imdb_id || '',
        item.tvdb_id ?? null,
        item.origin_country === null || item.origin_country === undefined
          ? null
          : JSON.stringify(item.origin_country),
        nextPos,
        now,
      )

    return { title: item, added: true }
  }

  remove(userId: number, kind: MediaKind, id: number): void {
    this.db
      .prepare(
        `DELETE FROM wishlist_items
         WHERE user_id = ? AND media_type = ? AND tmdb_id = ? AND trashed = 0`,
      )
      .run(userId, kind, id)
  }
}

let defaultLibrary: LibraryStore | null = null

export function getLibraryStore(): LibraryStore {
  if (!defaultLibrary) {
    defaultLibrary = new LibraryStore(getDatabase())
  }
  return defaultLibrary
}

export function resetLibraryStoreForTests(): void {
  defaultLibrary = null
}
