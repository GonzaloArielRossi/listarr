import { useForm } from '@tanstack/react-form'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router'
import { AlertCircle, Loader2, LogIn } from 'lucide-react'
import { useState } from 'react'
import { z } from 'zod'
import { currentUserQueryOptions, queryKeys } from '../lib/query-options'
import { loginFn } from '../server/functions'

const loginSearchSchema = z.object({
  redirect: z.string().optional().catch(undefined),
})

function safeRedirectTarget(raw: string | undefined): string {
  if (!raw) return '/'
  if (!raw.startsWith('/') || raw.startsWith('//')) return '/'
  return raw
}

export const Route = createFileRoute('/login')({
  validateSearch: loginSearchSchema,
  beforeLoad: async ({ context }) => {
    const user = await context.queryClient.ensureQueryData(currentUserQueryOptions())
    if (user) {
      throw redirect({ to: '/' })
    }
  },
  head: () => ({
    meta: [{ title: 'Sign in · Listarr' }],
  }),
  component: LoginPage,
})

function LoginPage() {
  const search = Route.useSearch()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [serverError, setServerError] = useState('')

  const loginMutation = useMutation({
    mutationFn: (values: { username: string; password: string }) =>
      loginFn({ data: values }),
    onSuccess: async (user) => {
      queryClient.clear()
      queryClient.setQueryData(queryKeys.currentUser, user)
      const target = safeRedirectTarget(search.redirect)
      await navigate({ to: target as '/' })
    },
    onError: (err) => {
      setServerError(err instanceof Error ? err.message : 'Sign in failed.')
    },
  })

  const form = useForm({
    defaultValues: {
      username: '',
      password: '',
    },
    onSubmit: async ({ value }) => {
      setServerError('')
      await loginMutation.mutateAsync({
        username: value.username.trim(),
        password: value.password,
      })
    },
  })

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-canvas px-4 py-12">
      <div className="w-full max-w-sm space-y-6">
        {/* Brand Header */}
        <div className="flex flex-col items-center text-center">
          <svg viewBox="0 0 64 64" aria-hidden="true" className="h-12 w-12">
            <rect width="64" height="64" rx="15" fill="#18181c" />
            <rect
              x="1.5"
              y="1.5"
              width="61"
              height="61"
              rx="13.5"
              fill="none"
              stroke="#ffffff"
              strokeOpacity="0.14"
              strokeWidth="2"
            />
            <rect x="11" y="16" width="5" height="6" rx="1.5" fill="#71717a" />
            <rect x="11" y="29" width="5" height="6" rx="1.5" fill="#71717a" />
            <rect x="11" y="42" width="5" height="6" rx="1.5" fill="#71717a" />
            <path d="M23 16h9v24h18v8H23V16Z" fill="#fafafa" />
            <path d="M39 17.5L51.5 25L39 32.5V17.5Z" fill="#38bdf8" />
          </svg>
          <h1 className="mt-4 text-xl font-semibold tracking-tight text-ink">Sign in to Listarr</h1>
          <p className="mt-1 text-xs text-ink-muted">
            Personal cinema wishlist, Prowlarr search, and RSS monitor.
          </p>
        </div>

        {/* Form Card */}
        <div className="rounded-2xl border border-white/[0.08] bg-surface p-6 shadow-2xl shadow-black/60">
          <form
            onSubmit={(event) => {
              event.preventDefault()
              event.stopPropagation()
              form.handleSubmit()
            }}
            className="space-y-4"
          >
            <form.Field
              name="username"
              validators={{
                onSubmit: ({ value }) =>
                  !value.trim() ? 'Username is required.' : undefined,
              }}
            >
              {(field) => (
                <div className="space-y-1.5">
                  <label htmlFor="login-username" className="block text-xs font-medium text-ink">
                    Username
                  </label>
                  <input
                    id="login-username"
                    type="text"
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                    autoComplete="username"
                    autoFocus
                    maxLength={64}
                    placeholder="admin"
                    aria-invalid={field.state.meta.errors.length > 0}
                    className="h-10 w-full rounded-xl border border-white/10 bg-canvas px-3 text-sm text-ink placeholder:text-ink-muted focus:border-white/25 focus:outline-none"
                  />
                  {field.state.meta.errors[0] ? (
                    <p className="text-xs text-danger-ink">{field.state.meta.errors[0]}</p>
                  ) : null}
                </div>
              )}
            </form.Field>

            <form.Field
              name="password"
              validators={{
                onSubmit: ({ value }) => (!value ? 'Password is required.' : undefined),
              }}
            >
              {(field) => (
                <div className="space-y-1.5">
                  <label htmlFor="login-password" className="block text-xs font-medium text-ink">
                    Password
                  </label>
                  <input
                    id="login-password"
                    type="password"
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                    autoComplete="current-password"
                    maxLength={128}
                    aria-invalid={field.state.meta.errors.length > 0}
                    className="h-10 w-full rounded-xl border border-white/10 bg-canvas px-3 text-sm text-ink placeholder:text-ink-muted focus:border-white/25 focus:outline-none"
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

            <button
              type="submit"
              disabled={loginMutation.isPending}
              className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover disabled:opacity-50"
            >
              {loginMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <LogIn className="h-4 w-4" aria-hidden="true" />
              )}
              <span>Sign in</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  )
}
