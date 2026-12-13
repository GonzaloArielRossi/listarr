import { describe, expect, it } from 'vitest'
import { AuthService } from '../auth'
import { hashPasswordSync, openDatabase, verifyPasswordSync } from '../db'
import { LibraryStore } from '../library'

describe('SQLite Database & AuthService', () => {
  it('hashes and verifies passwords with scrypt and rejects malformed hashes', () => {
    const hash = hashPasswordSync('super-secret-password')
    expect(hash.startsWith('scrypt$')).toBe(true)
    expect(verifyPasswordSync('super-secret-password', hash)).toBe(true)
    expect(verifyPasswordSync('wrong-password', hash)).toBe(false)
    expect(verifyPasswordSync('super-secret-password', 'plain$bad')).toBe(false)
  })

  it('seeds default admin/admin requiring password change when env vars are unset', () => {
    const prevUser = process.env.ADMIN_USERNAME
    const prevPass = process.env.ADMIN_PASSWORD
    delete process.env.ADMIN_USERNAME
    delete process.env.ADMIN_PASSWORD

    try {
      const db = openDatabase(':memory:')
      const auth = new AuthService(db)

      const { user, token } = auth.login('admin', 'admin')
      expect(user.username).toBe('admin')
      expect(user.role).toBe('admin')
      expect(user.mustChangePassword).toBe(true)

      const sessionUser = auth.getUserBySessionToken(token)
      expect(sessionUser).toEqual(user)

      // Logout revokes token
      auth.logout(token)
      expect(auth.getUserBySessionToken(token)).toBeNull()
      db.close()
    } finally {
      if (prevUser !== undefined) process.env.ADMIN_USERNAME = prevUser
      if (prevPass !== undefined) process.env.ADMIN_PASSWORD = prevPass
    }
  })

  it('seeds custom admin from ADMIN_USERNAME and ADMIN_PASSWORD without forced change', () => {
    const prevUser = process.env.ADMIN_USERNAME
    const prevPass = process.env.ADMIN_PASSWORD
    process.env.ADMIN_USERNAME = 'chief'
    process.env.ADMIN_PASSWORD = 'custom-strong-password'

    try {
      const db = openDatabase(':memory:')
      const auth = new AuthService(db)
      const { user } = auth.login('CHIEF', 'custom-strong-password')
      expect(user.username).toBe('chief')
      expect(user.role).toBe('admin')
      expect(user.mustChangePassword).toBe(false)
      expect(() => auth.login('admin', 'admin')).toThrow(/Invalid username or password/i)
      db.close()
    } finally {
      if (prevUser === undefined) delete process.env.ADMIN_USERNAME
      else process.env.ADMIN_USERNAME = prevUser
      if (prevPass === undefined) delete process.env.ADMIN_PASSWORD
      else process.env.ADMIN_PASSWORD = prevPass
    }
  })

  it('supports self-service password change, clears mustChangePassword, and revokes other sessions', () => {
    const db = openDatabase(':memory:')
    const auth = new AuthService(db)

    const sessionA = auth.login('admin', 'admin')
    const sessionB = auth.login('admin', 'admin')

    expect(() =>
      auth.changeOwnPassword(sessionA.user.id, 'wrong', 'newpassword123', sessionA.token),
    ).toThrow(/Current password is incorrect/i)

    expect(() =>
      auth.changeOwnPassword(sessionA.user.id, 'admin', 'short', sessionA.token),
    ).toThrow(/at least 8 characters/i)

    auth.changeOwnPassword(sessionA.user.id, 'admin', 'new-secure-pass', sessionA.token)

    // Kept current session, revoked other session
    const refreshed = auth.getUserBySessionToken(sessionA.token)
    expect(refreshed?.mustChangePassword).toBe(false)
    expect(auth.getUserBySessionToken(sessionB.token)).toBeNull()

    // Old password no longer works, new password works
    expect(() => auth.login('admin', 'admin')).toThrow(/Invalid username or password/i)
    const relogin = auth.login('admin', 'new-secure-pass')
    expect(relogin.user.username).toBe('admin')
    db.close()
  })

  it('enforces brute-force login rate limiting per client and username', () => {
    const db = openDatabase(':memory:')
    const auth = new AuthService(db)

    for (let i = 0; i < 12; i++) {
      expect(() => auth.login('admin', 'bad-password', '198.51.100.7')).toThrow(
        /Invalid username or password/i,
      )
    }

    expect(() => auth.login('admin', 'admin', '198.51.100.7')).toThrow(/Too many sign-in attempts/i)
    // Different client IP is unaffected
    expect(auth.login('admin', 'admin', '203.0.113.9').user.username).toBe('admin')
    db.close()
  })

  it('manages users, roles, password resets, cascades deletes, and protects last admin', async () => {
    const db = openDatabase(':memory:')
    const auth = new AuthService(db)
    const library = new LibraryStore(db)

    const admin = auth.listUsers()[0]!

    // Create standard user
    const bob = auth.createUser({ username: 'bob', password: 'bob-password', role: 'user' })
    expect(bob.role).toBe('user')
    expect(bob.wishlistCount).toBe(0)

    // Duplicate username rejected (case-insensitive)
    expect(() =>
      auth.createUser({ username: 'BOB', password: 'another-password', role: 'user' }),
    ).toThrow(/already taken/i)

    // Add item to Bob's wishlist so wishlistCount reflects it
    await library.add(bob.id, {
      id: 603,
      media_type: 'movie',
      title: 'The Matrix',
      original_title: 'The Matrix',
      release_date: '1999-03-31',
      status: 'Released',
      original_language: 'en',
      poster_path: '/matrix.jpg',
      imdb_id: 'tt0133093',
      origin_country: ['US'],
    })
    const listed = auth.listUsers()
    expect(listed.find((u) => u.id === bob.id)?.wishlistCount).toBe(1)

    // Guards against self-demotion and self-deletion
    expect(() => auth.updateUserRole(admin.id, admin.id, 'user')).toThrow(/own admin role/i)
    expect(() => auth.deleteUser(admin.id, admin.id)).toThrow(/own account/i)

    // Promote Bob to admin, then demote back
    const promoted = auth.updateUserRole(admin.id, bob.id, 'admin')
    expect(promoted.role).toBe('admin')
    const demoted = auth.updateUserRole(admin.id, bob.id, 'user')
    expect(demoted.role).toBe('user')

    // Admin password reset forces password change & revokes active sessions
    const bobSession = auth.login('bob', 'bob-password')
    expect(auth.getUserBySessionToken(bobSession.token)?.id).toBe(bob.id)

    auth.resetUserPassword(bob.id, 'temp-reset-pass')
    expect(auth.getUserBySessionToken(bobSession.token)).toBeNull()

    const bobRelogin = auth.login('bob', 'temp-reset-pass')
    expect(bobRelogin.user.mustChangePassword).toBe(true)

    // Deleting user cascades sessions & wishlist items
    auth.deleteUser(admin.id, bob.id)
    expect(auth.getUserBySessionToken(bobRelogin.token)).toBeNull()
    expect(await library.snapshot(bob.id)).toEqual([])
    expect(auth.listUsers()).toHaveLength(1)

    db.close()
  })
})
