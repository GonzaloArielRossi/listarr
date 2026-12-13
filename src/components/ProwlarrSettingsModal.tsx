import { useForm } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useStore } from '@tanstack/react-store'
import { AlertCircle, Loader2, Server } from 'lucide-react'
import { useEffect, useState } from 'react'
import { prowlarrSettingsQueryOptions, queryKeys } from '../lib/query-options'
import {
  closeProwlarrSettings,
  openProwlarrSearch,
  pushToast,
  uiStore,
} from '../lib/ui-store'
import { saveProwlarrSettingsFn } from '../server/functions'
import { Modal } from './ui/Modal'

export function ProwlarrSettingsModal() {
  const open = useStore(uiStore, (s) => s.prowlarrSettingsOpen)
  const pendingTitle = useStore(uiStore, (s) => s.prowlarrPendingTitle)
  const queryClient = useQueryClient()
  const { data: current } = useQuery(prowlarrSettingsQueryOptions())
  const [serverError, setServerError] = useState('')

  const saveMutation = useMutation({
    mutationFn: (values: { url: string; api_key: string }) =>
      saveProwlarrSettingsFn({ data: values }),
    onSuccess: (connection) => {
      queryClient.setQueryData(queryKeys.prowlarrSettings, connection)
      const nextTitle = pendingTitle
      closeProwlarrSettings()
      pushToast('Prowlarr connected successfully.', 'success')
      if (nextTitle) {
        openProwlarrSearch(nextTitle)
      }
    },
    onError: (err) => {
      setServerError(err instanceof Error ? err.message : 'Could not save Prowlarr connection.')
    },
  })

  const form = useForm({
    defaultValues: {
      url: current?.url || '',
      api_key: '',
    },
    onSubmit: async ({ value }) => {
      setServerError('')
      await saveMutation.mutateAsync({
        url: value.url.trim(),
        api_key: value.api_key,
      })
    },
  })

  useEffect(() => {
    if (open) {
      setServerError('')
      form.reset({
        url: current?.url || '',
        api_key: '',
      })
    }
  }, [open, current?.url])

  const connected = Boolean(current?.connected)

  return (
    <Modal
      open={open}
      onClose={closeProwlarrSettings}
      title={connected ? 'Prowlarr settings' : 'Connect Prowlarr'}
      subtitle="Enter the base URL reachable from the Listarr server and your Prowlarr API key."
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
          name="url"
          validators={{
            onSubmit: ({ value }) => {
              const trimmed = value.trim()
              if (!trimmed) return 'Prowlarr base URL is required.'
              try {
                const parsed = new URL(trimmed)
                if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
                  return 'URL must start with http:// or https://.'
                }
              } catch {
                return 'Enter a valid base URL, such as http://prowlarr:9696.'
              }
              return undefined
            },
          }}
        >
          {(field) => (
            <div className="space-y-1.5">
              <label htmlFor="prowlarr-url" className="block text-sm font-medium text-ink">
                Prowlarr URL
              </label>
              <input
                id="prowlarr-url"
                type="url"
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(e) => field.handleChange(e.target.value)}
                placeholder="http://prowlarr:9696"
                maxLength={1024}
                autoFocus
                aria-invalid={field.state.meta.errors.length > 0}
                className="h-11 w-full rounded-xl border border-white/10 bg-canvas px-3.5 text-sm text-ink placeholder:text-ink-muted focus:border-accent/70 focus:outline-none"
              />
              {field.state.meta.errors[0] ? (
                <p className="text-xs text-danger-ink">{field.state.meta.errors[0]}</p>
              ) : null}
            </div>
          )}
        </form.Field>

        <form.Field
          name="api_key"
          validators={{
            onSubmit: ({ value }) => {
              if (!connected && !value.trim()) {
                return 'API key is required for initial connection.'
              }
              if (/\s/.test(value.trim())) {
                return 'API key cannot contain whitespace.'
              }
              return undefined
            },
          }}
        >
          {(field) => (
            <div className="space-y-1.5">
              <label htmlFor="prowlarr-key" className="block text-sm font-medium text-ink">
                API key
              </label>
              <input
                id="prowlarr-key"
                type="password"
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(e) => field.handleChange(e.target.value)}
                placeholder={connected ? 'Leave blank to keep saved key' : 'Paste API key'}
                autoComplete="off"
                maxLength={256}
                aria-describedby="prowlarr-key-help"
                aria-invalid={field.state.meta.errors.length > 0}
                className="h-11 w-full rounded-xl border border-white/10 bg-canvas px-3.5 font-mono text-sm text-ink placeholder:font-sans placeholder:text-ink-muted focus:border-accent/70 focus:outline-none"
              />
              <p id="prowlarr-key-help" className="text-xs text-ink-muted">
                Find this in Prowlarr under Settings → General. Stored strictly server-side with 0600 permissions.
              </p>
              {field.state.meta.errors[0] ? (
                <p className="text-xs text-danger-ink">{field.state.meta.errors[0]}</p>
              ) : null}
            </div>
          )}
        </form.Field>

        {serverError ? (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-danger-border bg-danger-bg px-3.5 py-2.5 text-sm text-danger-ink"
          >
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{serverError}</span>
          </div>
        ) : null}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={closeProwlarrSettings}
            className="inline-flex h-10 items-center rounded-xl border border-white/10 bg-surface-elevated px-4 text-sm font-medium text-ink-secondary transition-colors hover:bg-surface-hover hover:text-ink"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saveMutation.isPending}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-accent px-4 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover disabled:opacity-50"
          >
            {saveMutation.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Server className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{connected ? 'Save connection' : 'Connect'}</span>
          </button>
        </div>
      </form>
    </Modal>
  )
}
