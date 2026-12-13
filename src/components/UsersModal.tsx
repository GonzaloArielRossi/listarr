import { useForm } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useStore } from '@tanstack/react-store'
import {
  AlertCircle,
  KeyRound,
  Loader2,
  Shield,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import {
  currentUserQueryOptions,
  queryKeys,
  usersListQueryOptions,
} from '../lib/query-options'
import {
  closeUsersModal,
  openConfirmDialog,
  pushToast,
  uiStore,
} from '../lib/ui-store'
import {
  createUserFn,
  deleteUserFn,
  resetUserPasswordFn,
  updateUserRoleFn,
} from '../server/functions'
import type { ManagedUser, UserRole } from '../types/auth'
import { Modal } from './ui/Modal'

export function UsersModal() {
  const open = useStore(uiStore, (s) => s.usersModalOpen)
  const queryClient = useQueryClient()
  const [tab, setTab] = useState<'list' | 'create'>('list')
  const [serverError, setServerError] = useState('')
  const [resetTarget, setResetTarget] = useState<ManagedUser | null>(null)
  const [resetPasswordValue, setResetPasswordValue] = useState('')

  const { data: me } = useQuery(currentUserQueryOptions())
  const { data: users = [], isLoading } = useQuery({
    ...usersListQueryOptions(),
    enabled: open && me?.role === 'admin',
  })

  useEffect(() => {
    if (open) {
      setTab('list')
      setServerError('')
      setResetTarget(null)
      setResetPasswordValue('')
    }
  }, [open])

  const createMutation = useMutation({
    mutationFn: (values: { username: string; password: string; role: UserRole }) =>
      createUserFn({ data: values }),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.users })
      pushToast(`Created user "${created.username}".`, 'success')
      createForm.reset()
      setTab('list')
    },
    onError: (err) => {
      setServerError(err instanceof Error ? err.message : 'Could not create user.')
    },
  })

  const roleMutation = useMutation({
    mutationFn: (values: { userId: number; role: UserRole }) =>
      updateUserRoleFn({ data: values }),
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.users })
      pushToast(`Updated ${updated.username} to ${updated.role}.`, 'success')
    },
    onError: (err) => {
      setServerError(err instanceof Error ? err.message : 'Could not update role.')
    },
  })

  const resetPwdMutation = useMutation({
    mutationFn: (values: { userId: number; newPassword: string }) =>
      resetUserPasswordFn({ data: values }),
    onSuccess: () => {
      pushToast(`Reset password for ${resetTarget?.username}.`, 'success')
      setResetTarget(null)
      setResetPasswordValue('')
    },
    onError: (err) => {
      setServerError(err instanceof Error ? err.message : 'Could not reset password.')
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (userId: number) => deleteUserFn({ data: { userId } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.users })
      pushToast('User deleted.', 'info')
    },
    onError: (err) => {
      setServerError(err instanceof Error ? err.message : 'Could not delete user.')
    },
  })

  const createForm = useForm({
    defaultValues: {
      username: '',
      password: '',
      role: 'user' as UserRole,
    },
    onSubmit: async ({ value }) => {
      setServerError('')
      await createMutation.mutateAsync({
        username: value.username.trim(),
        password: value.password,
        role: value.role,
      })
    },
  })

  const handleDelete = (user: ManagedUser) => {
    openConfirmDialog({
      title: `Delete user "${user.username}"?`,
      detail: `This will permanently delete "${user.username}", revoke their sessions, and remove their ${user.wishlistCount} wishlist ${user.wishlistCount === 1 ? 'title' : 'titles'}.`,
      confirmLabel: 'Delete user',
      onConfirm: () => deleteMutation.mutate(user.id),
    })
  }

  return (
    <Modal
      open={open}
      onClose={closeUsersModal}
      title="Users"
      subtitle="Each user has their own wishlist. Admins manage users, Prowlarr, and RSS feeds."
      size="lg"
    >
      <div className="space-y-4">
        {/* Tabs */}
        <div
          role="tablist"
          aria-label="User management tabs"
          className="grid grid-cols-2 gap-1 rounded-xl border border-white/[0.08] bg-canvas p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'list'}
            onClick={() => {
              setTab('list')
              setServerError('')
            }}
            className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors ${
              tab === 'list' ? 'bg-white/[0.1] text-ink' : 'text-ink-muted hover:text-ink'
            }`}
          >
            <Users className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Accounts ({users.length})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'create'}
            onClick={() => {
              setTab('create')
              setServerError('')
            }}
            className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors ${
              tab === 'create' ? 'bg-white/[0.1] text-ink' : 'text-ink-muted hover:text-ink'
            }`}
          >
            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Create user</span>
          </button>
        </div>

        {serverError ? (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-danger-border bg-danger-bg px-3.5 py-2.5 text-xs text-danger-ink"
          >
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{serverError}</span>
          </div>
        ) : null}

        {tab === 'list' ? (
          <div className="space-y-3">
            {isLoading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-sm text-ink-muted">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Loading users…</span>
              </div>
            ) : (
              <ul className="divide-y divide-white/[0.06]">
                {users.map((user) => {
                  const isSelf = me?.id === user.id
                  const isResetting = resetTarget?.id === user.id
                  return (
                    <li key={user.id} className="space-y-2.5 py-3 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-medium text-ink">
                              {user.username}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                                user.role === 'admin'
                                  ? 'border-theatrical-border bg-theatrical-bg text-theatrical-ink'
                                  : 'border-white/10 bg-surface-elevated text-ink-muted'
                              }`}
                            >
                              {user.role === 'admin' ? (
                                <Shield className="h-2.5 w-2.5" aria-hidden="true" />
                              ) : null}
                              {user.role}
                            </span>
                            {isSelf ? (
                              <span className="text-[11px] text-ink-muted">(you)</span>
                            ) : null}
                          </div>
                          <p className="mt-0.5 font-mono text-[11px] text-ink-muted">
                            {user.wishlistCount} {user.wishlistCount === 1 ? 'title' : 'titles'}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5">
                          {!isSelf ? (
                            <button
                              type="button"
                              disabled={roleMutation.isPending}
                              onClick={() => {
                                setServerError('')
                                roleMutation.mutate({
                                  userId: user.id,
                                  role: user.role === 'admin' ? 'user' : 'admin',
                                })
                              }}
                              className="inline-flex h-8 items-center rounded-lg border border-white/[0.08] bg-surface-elevated px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-white/20 hover:text-ink disabled:opacity-45"
                            >
                              {user.role === 'admin' ? 'Make user' : 'Make admin'}
                            </button>
                          ) : null}

                          <button
                            type="button"
                            onClick={() => {
                              setServerError('')
                              setResetTarget(isResetting ? null : user)
                              setResetPasswordValue('')
                            }}
                            aria-label={`Reset password for ${user.username}`}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/[0.08] bg-surface-elevated px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-white/20 hover:text-ink"
                          >
                            <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                            <span className="hidden sm:inline">Password</span>
                          </button>

                          {!isSelf ? (
                            <button
                              type="button"
                              disabled={deleteMutation.isPending}
                              onClick={() => handleDelete(user)}
                              aria-label={`Delete ${user.username}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-danger-border bg-danger-bg text-danger-ink transition-colors hover:bg-[#3a151c] disabled:opacity-45"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          ) : null}
                        </div>
                      </div>

                      {isResetting ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault()
                            setServerError('')
                            resetPwdMutation.mutate({
                              userId: user.id,
                              newPassword: resetPasswordValue,
                            })
                          }}
                          className="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.08] bg-canvas p-2.5"
                        >
                          <label className="sr-only" htmlFor={`reset-pwd-${user.id}`}>
                            New password for {user.username}
                          </label>
                          <input
                            id={`reset-pwd-${user.id}`}
                            type="password"
                            value={resetPasswordValue}
                            onChange={(e) => setResetPasswordValue(e.target.value)}
                            placeholder="New password (min 8 chars)"
                            minLength={8}
                            maxLength={128}
                            required
                            className="h-8 min-w-[12rem] flex-1 rounded-lg border border-white/10 bg-surface px-2.5 text-xs text-ink placeholder:text-ink-muted focus:border-white/25 focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={resetPwdMutation.isPending || resetPasswordValue.length < 8}
                            className="inline-flex h-8 items-center rounded-lg bg-accent px-3 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-45"
                          >
                            {resetPwdMutation.isPending ? 'Saving…' : 'Set password'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setResetTarget(null)}
                            className="inline-flex h-8 items-center rounded-lg border border-white/10 px-2.5 text-xs text-ink-muted hover:text-ink"
                          >
                            Cancel
                          </button>
                        </form>
                      ) : null}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              event.stopPropagation()
              createForm.handleSubmit()
            }}
            className="space-y-4"
          >
            <createForm.Field
              name="username"
              validators={{
                onSubmit: ({ value }) => {
                  const trimmed = value.trim()
                  if (trimmed.length < 3) return 'Username must be at least 3 characters.'
                  if (!/^[a-zA-Z0-9._-]+$/.test(trimmed)) {
                    return 'Use only letters, numbers, dots, underscores, or hyphens.'
                  }
                  return undefined
                },
              }}
            >
              {(field) => (
                <div className="space-y-1.5">
                  <label htmlFor="new-user-name" className="block text-xs font-medium text-ink">
                    Username
                  </label>
                  <input
                    id="new-user-name"
                    type="text"
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                    placeholder="e.g. alex"
                    maxLength={32}
                    autoComplete="off"
                    className="h-10 w-full rounded-xl border border-white/10 bg-canvas px-3 text-sm text-ink placeholder:text-ink-muted focus:border-white/25 focus:outline-none"
                  />
                  {field.state.meta.errors[0] ? (
                    <p className="text-xs text-danger-ink">{field.state.meta.errors[0]}</p>
                  ) : null}
                </div>
              )}
            </createForm.Field>

            <createForm.Field
              name="password"
              validators={{
                onSubmit: ({ value }) =>
                  value.length < 8 ? 'Password must be at least 8 characters.' : undefined,
              }}
            >
              {(field) => (
                <div className="space-y-1.5">
                  <label htmlFor="new-user-pass" className="block text-xs font-medium text-ink">
                    Password
                  </label>
                  <input
                    id="new-user-pass"
                    type="password"
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                    placeholder="Minimum 8 characters"
                    maxLength={128}
                    autoComplete="new-password"
                    className="h-10 w-full rounded-xl border border-white/10 bg-canvas px-3 text-sm text-ink placeholder:text-ink-muted focus:border-white/25 focus:outline-none"
                  />
                  {field.state.meta.errors[0] ? (
                    <p className="text-xs text-danger-ink">{field.state.meta.errors[0]}</p>
                  ) : null}
                </div>
              )}
            </createForm.Field>

            <createForm.Field name="role">
              {(field) => (
                <div className="space-y-1.5">
                  <label htmlFor="new-user-role" className="block text-xs font-medium text-ink">
                    Role
                  </label>
                  <select
                    id="new-user-role"
                    value={field.state.value}
                    onChange={(e) => field.handleChange(e.target.value as UserRole)}
                    className="h-10 w-full rounded-xl border border-white/10 bg-canvas px-3 text-sm text-ink focus:border-white/25 focus:outline-none"
                  >
                    <option value="user">User (personal wishlist + search)</option>
                    <option value="admin">Admin (full user, Prowlarr & RSS management)</option>
                  </select>
                </div>
              )}
            </createForm.Field>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setTab('list')}
                className="inline-flex h-9 items-center rounded-lg border border-white/10 bg-surface-elevated px-3.5 text-xs font-medium text-ink-secondary hover:text-ink"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={createMutation.isPending}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-50"
              >
                {createMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Create user</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  )
}
