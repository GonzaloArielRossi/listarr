import path from 'node:path'
import type { MediaKind, StoredTitle, Title } from '../types/media'
import { getServerConfig } from './env'
import { readJSONFile, withFileLock, writeJSONAtomic } from './storage'

export function hasCompleteMetadata(item: Title): boolean {
  return item.origin_country !== null && item.origin_country !== undefined && (item.media_type !== 'tv' || item.tvdb_id !== undefined)
}

function stripStoredFields(item: StoredTitle): Title {
  const { trashed: _trashed, ...publicTitle } = item
  return publicTitle
}

export class LibraryStore {
  private loaded = false
  private titles: StoredTitle[] = []

  constructor(private readonly filePath: string) {}

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return
    const parsed = await readJSONFile<StoredTitle[]>(this.filePath, [])
    this.titles = Array.isArray(parsed) ? parsed : []
    this.loaded = true
  }

  async snapshot(): Promise<Title[]> {
    return withFileLock(this.filePath, async () => {
      await this.ensureLoaded()
      return this.titles.filter((item) => !item.trashed).map(stripStoredFields)
    })
  }

  async find(kind: MediaKind, id: number): Promise<StoredTitle | undefined> {
    return withFileLock(this.filePath, async () => {
      await this.ensureLoaded()
      return this.titles.find((item) => item.media_type === kind && item.id === id)
    })
  }

  async fillMetadata(details: Title): Promise<{ title: Title; found: boolean }> {
    return withFileLock(this.filePath, async () => {
      await this.ensureLoaded()
      const index = this.titles.findIndex(
        (item) => item.media_type === details.media_type && item.id === details.id,
      )
      if (index === -1) {
        return { title: details, found: false }
      }

      const current = this.titles[index]
      if (hasCompleteMetadata(current)) {
        return { title: stripStoredFields(current), found: true }
      }

      const updated: StoredTitle = {
        ...current,
        origin_country: current.origin_country ?? details.origin_country ?? [],
        tvdb_id: current.tvdb_id ?? details.tvdb_id,
        imdb_id: current.imdb_id || details.imdb_id,
        release_date: current.release_date || details.release_date,
      }

      const next = [...this.titles]
      next[index] = updated
      await writeJSONAtomic(this.filePath, next)
      this.titles = next
      return { title: stripStoredFields(updated), found: true }
    })
  }

  async add(item: Title): Promise<{ title: Title; added: boolean }> {
    return withFileLock(this.filePath, async () => {
      await this.ensureLoaded()
      const index = this.titles.findIndex(
        (current) => current.media_type === item.media_type && current.id === item.id,
      )
      if (index !== -1) {
        const current = this.titles[index]
        if (!current.trashed) {
          return { title: stripStoredFields(current), added: false }
        }
        const restoredItem: StoredTitle = stripStoredFields(current)
        const next = [restoredItem, ...this.titles.slice(0, index), ...this.titles.slice(index + 1)]
        await writeJSONAtomic(this.filePath, next)
        this.titles = next
        return { title: stripStoredFields(restoredItem), added: true }
      }

      const next: StoredTitle[] = [item, ...this.titles]
      await writeJSONAtomic(this.filePath, next)
      this.titles = next
      return { title: item, added: true }
    })
  }

  async remove(kind: MediaKind, id: number): Promise<void> {
    return withFileLock(this.filePath, async () => {
      await this.ensureLoaded()
      const index = this.titles.findIndex(
        (item) => item.media_type === kind && item.id === id && !item.trashed,
      )
      if (index === -1) return
      const next = [...this.titles.slice(0, index), ...this.titles.slice(index + 1)]
      await writeJSONAtomic(this.filePath, next)
      this.titles = next
    })
  }
}

let defaultLibrary: LibraryStore | null = null

export function getLibraryStore(): LibraryStore {
  if (!defaultLibrary) {
    const { dataDir } = getServerConfig()
    defaultLibrary = new LibraryStore(path.join(dataDir, 'wishlist.json'))
  }
  return defaultLibrary
}

export function resetLibraryStoreForTests() {
  defaultLibrary = null
}
