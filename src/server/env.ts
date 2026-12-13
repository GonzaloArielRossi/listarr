import path from 'node:path'

export interface ServerConfig {
  tmdbApiKey: string
  tmdbRegion: string
  tmdbBaseUrl: string
  dataDir: string
}

let cachedConfig: ServerConfig | null = null

export function getServerConfig(): ServerConfig {
  if (cachedConfig) return cachedConfig

  const rawRegion = (process.env.TMDB_REGION || 'AR').trim().toUpperCase()
  if (!/^[A-Z]{2}$/.test(rawRegion)) {
    throw new Error('TMDB_REGION must be a two-letter ISO 3166-1 country code.')
  }

  const dataDir = path.resolve(process.env.DATA_DIR?.trim() || 'data')

  cachedConfig = {
    tmdbApiKey: (process.env.TMDB_API_KEY || '').trim(),
    tmdbRegion: rawRegion,
    tmdbBaseUrl: (process.env.TMDB_BASE_URL || 'https://api.themoviedb.org/3').replace(/\/+$/, ''),
    dataDir,
  }
  return cachedConfig
}

/** Used in tests to reset cached env configuration. */
export function resetServerConfigForTests() {
  cachedConfig = null
}
