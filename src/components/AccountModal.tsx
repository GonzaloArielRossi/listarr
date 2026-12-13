import { useForm } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useStore } from '@tanstack/react-store'
import { AlertCircle, KeyRound, Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { currentUserQueryOptions, queryKeys } from '../lib/query-options'
import { closeAccountModal, pushToast, uiStore } from '../lib/ui-store'
import { changeOwnPasswordFn } from '../server/functions'
import type { PublicUser } from '../types/auth'
import { Modal } from './ui/Modal'

export function AccountModal() {
  const open = useStore(uiStore, (s) => s.accountModalOpen)
  const queryClient = useQueryClient()
  const { data: me } = useQuery(currentUserQueryOptions())
  const [serverError, setServerError] = useState('')

  const mutation = useMutation({
    mutationFn: (values: { currentPassword: string; newPassword: string }) =>
      changeOwnPasswordFn({ data: values }),
    onSuccess: () => {
      queryClient.setQueryData<PublicUser | null>(queryKeys.currentUser, (prev) =>
        prev ? { ...prev, mustChangePassword: false } : prev,
      )
      closeAccountModal()
      pushToast('Password updated. Other sessions signed out.', 'success')
    },
    onError: (err) => {
      setServerError(err instanceof Error ? err.message : 'Could not change password.')
    },
  })

  const form = useForm({
    defaultValues: {
      currentPassword: '',
      newPassword: '',
      confirmPassword: '',
    },
    onSubmit: async ({ value }) => {
      setServerError('')
      await mutation.mutateAsync({
        currentPassword: value.currentPassword,
        newPassword: value.newPassword,
      })
    },
  })

  useEffect(() => {
    if (open) {
      setServerError('')
      form.reset()
    }
  }, [open])

  return (
    <Modal
      open={open}
      onClose={closeAccountModal}
      title="Change password"
      subtitle={me ? `Signed in as ${me.username} (${me.role})` : undefined}
      size="sm"
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          event.stopPropagation()
          form.handleSubmit()
        }}
        className="space-y-4"
      >
        <form.Field
          name="currentPassword"
          validators={{
            onSubmit: ({ value }) => (!value ? 'Enter your current password.' : undefined),
          }}
        >
          {(field) => (
            <div className="space-y-1.5">
              <label htmlFor="acct-current-pwd" className="block text-xs font-medium text-ink">
                Current password
              </label>
              <input
                id="acct-current-pwd"
                type="password"
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(e) => field.handleChange(e.target.value)}
                autoComplete="current-password"
                autoFocus
                className="h-10 w-full rounded-xl border border-white/10 bg-canvas px-3 text-sm text-ink focus:border-white/25 focus:outline-none"
              />
              {field.state.meta.errors[0] ? (
                <p className="text-xs text-danger-ink">{field.state.meta.errors[0]}</p>
              ) : null}
            </div>
          )}
        </form.Field>

        <form.Field
          name="newPassword"
          validators={{
            onSubmit: ({ value }) =>
              value.length < 8 ? 'New password must be at least 8 characters.' : undefined,
          }}
        >
          {(field) => (
            <div className="space-y-1.5">
              <label htmlFor="acct-new-pwd" className="block text-xs font-medium text-ink">
                New password
              </label>
              <input
                id="acct-new-pwd"
                type="password"
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(e) => field.handleChange(e.target.value)}
                placeholder="Minimum 8 characters"
                autoComplete="new-password"
                className="h-10 w-full rounded-xl border border-white/10 bg-canvas px-3 text-sm text-ink placeholder:text-ink-muted focus:border-white/25 focus:outline-none"
              />
              {field.state.meta.errors[0] ? (
                <p className="text-xs text-danger-ink">{field.state.meta.errors[0]}</p>
              ) : null}
            </div>
          )}
        </form.Field>

        <form.Field
          name="confirmPassword"
          validators={{
            onSubmit: ({ value, fieldApi }) => {
              const next = fieldApi.form.getFieldValue('newPassword')
              if (value !== next) return 'Passwords do not match.'
              return undefined
            },
          }}
        >
          {(field) => (
            <div className="space-y-1.5">
              <label htmlFor="acct-confirm-pwd" className="block text-xs font-medium text-ink">
                Confirm new password
              </label>
              <input
                id="acct-confirm-pwd"
                type="password"
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(e) => field.handleChange(e.target.value)}
                autoComplete="new-password"
                className="h-10 w-full rounded-xl border border-white/10 bg-canvas px-3 text-sm text-ink focus:border-white/25 focus:outline-none"
              />
              {field.state.meta.errors[0] ? (
                <p className="text-xs text-danger-ink">{field.state.meta.errors[0]}</p>
              ) : null}
            </div>
          )}
        </form.Field>

        {serverError ? (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-danger-border bg-danger-bg px-3 py-2.5 text-xs text-danger-ink"
          >
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{serverError}</span>
          </div>
        ) : null}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={closeAccountModal}
            className="inline-flex h-9 items-center rounded-lg border border-white/10 bg-surface-elevated px-3.5 text-xs font-medium text-ink-secondary hover:text-ink"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={mutation.isPending}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-xs font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-50"
          >
            {mutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Update password</span>
          </button>
        </div>
      </form>
    </Modal>
  )
}
