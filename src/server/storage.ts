import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

const fileLocks = new Map<string, Promise<void>>()

/** Serialize async mutations targeting the same JSON file path. */
export async function withFileLock<T>(filePath: string, fn: () => Promise<T>): Promise<T> {
  const resolved = path.resolve(filePath)
  const previous = fileLocks.get(resolved) ?? Promise.resolve()
  let release!: () => void
  const current = new Promise<void>((resolve) => {
    release = resolve
  })
  const tail = previous.then(() => current)
  fileLocks.set(resolved, tail)

  await previous
  try {
    return await fn()
  } finally {
    release()
    if (fileLocks.get(resolved) === tail) {
      fileLocks.delete(resolved)
    }
  }
}

async function assertNotSymlink(filePath: string): Promise<void> {
  try {
    const stats = await fs.lstat(filePath)
    if (stats.isSymbolicLink()) {
      throw new Error(`Refusing to access symlinked data file: ${path.basename(filePath)}`)
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return
    throw err
  }
}

/**
 * Safely reads a JSON file, returning fallback if it does not exist.
 * Rejects symlinked data files for host filesystem isolation.
 */
export async function readJSONFile<T>(filePath: string, fallback: T): Promise<T> {
  await assertNotSymlink(filePath)
  try {
    const raw = await fs.readFile(filePath, 'utf8')
    return JSON.parse(raw) as T
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 })
      return fallback
    }
    throw err
  }
}

/**
 * Atomically writes JSON to disk using a temporary file with 0o600 permissions,
 * fsync, and atomic rename to prevent corruption or partial reads.
 */
export async function writeJSONAtomic(filePath: string, value: unknown): Promise<void> {
  const dir = path.dirname(filePath)
  await fs.mkdir(dir, { recursive: true, mode: 0o700 })
  await assertNotSymlink(filePath)

  const tempName = `.listarr-${crypto.randomBytes(8).toString('hex')}.tmp`
  const tempPath = path.join(dir, tempName)
  const payload = JSON.stringify(value, null, 2) + '\n'

  let handle: fs.FileHandle | null = null
  try {
    handle = await fs.open(tempPath, 'wx', 0o600)
    await handle.writeFile(payload, 'utf8')
    await handle.sync()
    await handle.close()
    handle = null
    await fs.chmod(tempPath, 0o600)
    await fs.rename(tempPath, filePath)
  } catch (err) {
    if (handle) {
      await handle.close().catch(() => {})
    }
    await fs.unlink(tempPath).catch(() => {})
    throw err
  }
}
