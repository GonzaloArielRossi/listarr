import crypto from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  deleteCookie,
  getCookie,
  getRequest,
  setCookie,
} from '@tanstack/react-start/server'
import {
  newPasswordSchema,
  usernameSchema,
  type ManagedUser,
  type PublicUser,
  type UserRole,
} from '../types/auth'
import { getDatabase, hashPasswordSync, verifyPasswordSync } from './db'
import { getClientIdentifier, SlidingWindowRateLimiter } from './security'

export const SESSION_COOKIE_NAME = 'listarr_session'
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000 // 30 days
const SESSION_RENEW_THRESHOLD_MS = 24 * 60 * 60 * 1000 // slide expiry every 24h

export class AuthError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number,
  ) {
    super(message)
    this.name = 'AuthError'
  }
}

function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex')
}

function mapPublicUser(row: Record<string, unknown>): PublicUser {
  return {
    id: Number(row.id),
    username: String(row.username),
    role: row.role === 'admin' ? 'admin' : 'user',
    mustChangePassword: Number(row.must_change_password) === 1,
    createdAt: String(row.created_at),
  }
}

export class AuthService {
  private readonly loginLimiter = new SlidingWindowRateLimiter(12, 15 * 60 * 1000)

  constructor(private readonly db: DatabaseSync) {}

  private pruneExpiredSessions(now = Date.now()): void {
    this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now)
  }

  login(
    username: string,
    password: string,
    clientKey = 'local',
  ): { user: PublicUser; token: string } {
    const cleanUser = username.trim()
    const rateKey = `${clientKey}:${cleanUser.toLowerCase()}`
    if (!this.loginLimiter.allow(rateKey)) {
      throw new AuthError('Too many sign-in attempts. Wait 15 minutes and try again.', 429)
    }

    const row = this.db
      .prepare(
        `SELECT id, username, password_hash, role, must_change_password, created_at
         FROM users WHERE username = ? COLLATE NOCASE`,
      )
      .get(cleanUser) as Record<string, unknown> | undefined

    if (!row || !verifyPasswordSync(password, String(row.password_hash))) {
      throw new AuthError('Invalid username or password.', 401)
    }

    this.pruneExpiredSessions()
    const token = crypto.randomBytes(32).toString('base64url')
    const now = Date.now()
    this.db
      .prepare(
        `INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(hashSessionToken(token), Number(row.id), now + SESSION_TTL_MS, new Date(now).toISOString())

    return { user: mapPublicUser(row), token }
  }

  getUserBySessionToken(token: string | undefined): PublicUser | null {
    if (!token || token.length < 16 || token.length > 256) return null
    const tokenHash = hashSessionToken(token)
    const now = Date.now()
    const row = this.db
      .prepare(
        `SELECT u.id, u.username, u.role, u.must_change_password, u.created_at, s.expires_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ?`,
      )
      .get(tokenHash) as Record<string, unknown> | undefined

    if (!row) return null
    const expiresAt = Number(row.expires_at)
    if (expiresAt <= now) {
      this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash)
      return null
    }

    // Slide session expiry forward if > 24h elapsed
    if (expiresAt - now < SESSION_TTL_MS - SESSION_RENEW_THRESHOLD_MS) {
      this.db
        .prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?')
        .run(now + SESSION_TTL_MS, tokenHash)
    }

    return mapPublicUser(row)
  }

  logout(token: string | undefined): void {
    if (!token) return
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashSessionToken(token))
  }

  changeOwnPassword(
    userId: number,
    currentPassword: string,
    newPassword: string,
    keepToken?: string,
  ): void {
    const parsed = newPasswordSchema.safeParse(newPassword)
    if (!parsed.success) {
      throw new AuthError(parsed.error.issues[0]?.message || 'Invalid new password.', 400)
    }

    const row = this.db
      .prepare('SELECT password_hash FROM users WHERE id = ?')
      .get(userId) as { password_hash: string } | undefined

    if (!row || !verifyPasswordSync(currentPassword, row.password_hash)) {
      throw new AuthError('Current password is incorrect.', 400)
    }

    this.db
      .prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?')
      .run(hashPasswordSync(newPassword), userId)

    // Revoke all other sessions for security
    if (keepToken) {
      this.db
        .prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?')
        .run(userId, hashSessionToken(keepToken))
    } else {
      this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId)
    }
  }

  listUsers(): ManagedUser[] {
    const rows = this.db
      .prepare(
        `SELECT u.id, u.username, u.role, u.must_change_password, u.created_at,
                (SELECT COUNT(*) FROM wishlist_items w WHERE w.user_id = u.id AND w.trashed = 0) AS wishlist_count
         FROM users u
         ORDER BY u.id ASC`,
      )
      .all() as Array<Record<string, unknown>>

    return rows.map((row) => ({
      ...mapPublicUser(row),
      wishlistCount: Number(row.wishlist_count ?? 0),
    }))
  }

  createUser(input: { username: string; password: string; role: UserRole }): ManagedUser {
    const userRes = usernameSchema.safeParse(input.username)
    if (!userRes.success) {
      throw new AuthError(userRes.error.issues[0]?.message || 'Invalid username.', 400)
    }
    const passRes = newPasswordSchema.safeParse(input.password)
    if (!passRes.success) {
      throw new AuthError(passRes.error.issues[0]?.message || 'Invalid password.', 400)
    }

    const username = userRes.data
    const existing = this.db
      .prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE')
      .get(username)
    if (existing) {
      throw new AuthError(`Username "${username}" is already taken.`, 409)
    }

    const now = new Date().toISOString()
    const result = this.db
      .prepare(
        `INSERT INTO users (username, password_hash, role, must_change_password, created_at)
         VALUES (?, ?, ?, 0, ?)`,
      )
      .run(username, hashPasswordSync(passRes.data), input.role, now)

    return {
      id: Number(result.lastInsertRowid),
      username,
      role: input.role,
      mustChangePassword: false,
      createdAt: now,
      wishlistCount: 0,
    }
  }

  private countAdmins(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'")
      .get() as { count: number }
    return Number(row.count)
  }

  updateUserRole(actorId: number, targetUserId: number, role: UserRole): PublicUser {
    if (actorId === targetUserId && role !== 'admin') {
      throw new AuthError('You cannot remove your own admin role.', 400)
    }
    const target = this.db
      .prepare('SELECT id, username, role, must_change_password, created_at FROM users WHERE id = ?')
      .get(targetUserId) as Record<string, unknown> | undefined
    if (!target) {
      throw new AuthError('User not found.', 404)
    }
    if (target.role === 'admin' && role !== 'admin' && this.countAdmins() <= 1) {
      throw new AuthError('At least one admin account is required.', 400)
    }

    this.db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, targetUserId)
    return { ...mapPublicUser(target), role }
  }

  resetUserPassword(targetUserId: number, newPassword: string): void {
    const passRes = newPasswordSchema.safeParse(newPassword)
    if (!passRes.success) {
      throw new AuthError(passRes.error.issues[0]?.message || 'Invalid password.', 400)
    }
    const target = this.db
      .prepare('SELECT id FROM users WHERE id = ?')
      .get(targetUserId)
    if (!target) {
      throw new AuthError('User not found.', 404)
    }

    this.db
      .prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?')
      .run(hashPasswordSync(passRes.data), targetUserId)
    this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetUserId)
  }

  deleteUser(actorId: number, targetUserId: number): void {
    if (actorId === targetUserId) {
      throw new AuthError('You cannot delete your own account.', 400)
    }
    const target = this.db
      .prepare('SELECT id, role FROM users WHERE id = ?')
      .get(targetUserId) as { id: number; role: string } | undefined
    if (!target) {
      throw new AuthError('User not found.', 404)
    }
    if (target.role === 'admin' && this.countAdmins() <= 1) {
      throw new AuthError('Cannot delete the last admin account.', 400)
    }
    this.db.prepare('DELETE FROM users WHERE id = ?').run(targetUserId)
  }
}

let defaultAuth: AuthService | null = null

export function getAuthService(): AuthService {
  if (!defaultAuth) {
    defaultAuth = new AuthService(getDatabase())
  }
  return defaultAuth
}

export function resetAuthServiceForTests(): void {
  defaultAuth = null
}

// ── Request / Cookie Helpers (TanStack Start Server Context) ───────────────

export function isSecureRequest(): boolean {
  try {
    const req = getRequest()
    const proto =
      req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase() ||
      new URL(req.url).protocol.replace(':', '')
    return proto === 'https'
  } catch {
    return false
  }
}

export function setSessionCookie(token: string): void {
  setCookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureRequest(),
    path: '/',
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  })
}

export function clearSessionCookie(): void {
  deleteCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecureRequest(),
    path: '/',
  })
}

export function getSessionTokenFromCookie(): string | undefined {
  return getCookie(SESSION_COOKIE_NAME)
}

export function getCurrentUserFromSession(): PublicUser | null {
  const token = getSessionTokenFromCookie()
  return getAuthService().getUserBySessionToken(token)
}

export function requireAuthUser(): PublicUser {
  const user = getCurrentUserFromSession()
  if (!user) {
    throw new AuthError('Authentication required.', 401)
  }
  return user
}

export function requireAdminUser(): PublicUser {
  const user = requireAuthUser()
  if (user.role !== 'admin') {
    throw new AuthError('Administrator privileges required.', 403)
  }
  return user
}

export function getClientKeyFromRequest(): string {
  try {
    return getClientIdentifier(getRequest())
  } catch {
    return 'local'
  }
}
