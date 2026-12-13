import { useForm } from '@tanstack/react-form'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useStore } from '@tanstack/react-store'
import { AlertCircle, Loader2, Plus, Rss, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { queryKeys, rssSourcesQueryOptions } from '../lib/query-options'
import {
  closeRssSettings,
  openConfirmDialog,
  pushToast,
  uiStore,
} from '../lib/ui-store'
import { addRssSourceFn, deleteRssSourceFn } from '../server/functions'
import type { PublicRSSSource } from '../types/media'
import { Modal } from './ui/Modal'

export function RssSettingsModal() {
  const open = useStore(uiStore, (s) => s.rssSettingsOpen)
  const [tab, setTab] = useState<'add' | 'manage'>('add')
  const [serverError, setServerError] = useState('')
  const queryClient = useQueryClient()

  const { data: sources = [], isLoading: sourcesLoading } = useQuery({
    ...rssSourcesQueryOptions(),
    enabled: open,
  })

  const addMutation = useMutation({
    mutationFn: (values: { name: string; url: string }) => addRssSourceFn({ data: values }),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: queryKeys.rssSources })
      queryClient.invalidateQueries({ queryKey: queryKeys.releases })
      queryClient.invalidateQueries({ queryKey: ['rss', 'releases-pages'] })
      pushToast(`Added RSS feed for ${created.name}.`, 'success')
      form.reset()
    },
    onError: (err) => {
      setServerError(err instanceof Error ? err.message : 'Could not add RSS feed.')
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteRssSourceFn({ data: { id } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.rssSources })
      queryClient.invalidateQueries({ queryKey: queryKeys.releases })
      queryClient.invalidateQueries({ queryKey: ['rss', 'releases-pages'] })
      pushToast('RSS feed removed.', 'info')
    },
    onError: (err) => {
      setServerError(err instanceof Error ? err.message : 'Could not remove RSS feed.')
    },
  })

  const form = useForm({
    defaultValues: {
      name: '',
      url: '',
    },
    onSubmit: async ({ value }) => {
      setServerError('')
      await addMutation.mutateAsync({
        name: value.name.trim(),
        url: value.url.trim(),
      })
    },
  })

  useEffect(() => {
    if (open) {
      setTab('add')
      setServerError('')
      form.reset()
    }
  }, [open])

  const handleRemove = (source: PublicRSSSource) => {
    openConfirmDialog({
      title: 'Remove this RSS feed?',
      detail: `Listarr will stop showing releases from ${source.name}.`,
      confirmLabel: 'Remove feed',
      onConfirm: () => deleteMutation.mutate(source.id),
    })
  }

  return (
    <Modal
      open={open}
      onClose={closeRssSettings}
      title="RSS feeds"
      subtitle="Add up to 12 tracker RSS or Atom feeds. Private feed URLs and keys stay strictly server-side."
      size="sm"
    >
      <div className="space-y-4">
        {/* Tabs */}
        <div
          role="tablist"
          aria-label="Feed settings"
          className="grid grid-cols-2 gap-1 rounded-xl border border-white/[0.08] bg-canvas p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'add'}
            onClick={() => {
              setTab('add')
              setServerError('')
            }}
            className={`h-9 rounded-lg text-sm font-semibold transition-colors ${
              tab === 'add'
                ? 'bg-surface-elevated text-accent'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            Add feed
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'manage'}
            onClick={() => {
              setTab('manage')
              setServerError('')
            }}
            className={`h-9 rounded-lg text-sm font-semibold transition-colors ${
              tab === 'manage'
                ? 'bg-surface-elevated text-accent'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            Manage feeds ({sources.length})
          </button>
        </div>

        {tab === 'add' ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              event.stopPropagation()
              form.handleSubmit()
            }}
            className="space-y-4"
          >
            <form.Field
              name="name"
              validators={{
                onSubmit: ({ value }) =>
                  value.trim().length > 100 ? 'Tracker name must be 100 characters or less.' : undefined,
              }}
            >
              {(field) => (
                <div className="space-y-1.5">
                  <label htmlFor="rss-name" className="block text-sm font-medium text-ink">
                    Tracker name <span className="text-ink-muted">(optional)</span>
                  </label>
                  <input
                    id="rss-name"
                    type="text"
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                    placeholder="Uses the feed’s hostname"
                    maxLength={100}
                    autoComplete="off"
                    className="h-11 w-full rounded-xl border border-white/10 bg-canvas px-3.5 text-sm text-ink placeholder:text-ink-muted focus:border-accent/70 focus:outline-none"
                  />
                  {field.state.meta.errors[0] ? (
                    <p className="text-xs text-danger-ink">{field.state.meta.errors[0]}</p>
                  ) : null}
                </div>
              )}
            </form.Field>

            <form.Field
              name="url"
              validators={{
                onSubmit: ({ value }) => {
                  const trimmed = value.trim()
                  if (!trimmed) return 'RSS or Atom link is required.'
                  try {
                    const parsed = new URL(trimmed)
                    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
                      return 'Feed link must start with https:// or http://.'
                    }
                  } catch {
                    return 'Enter a valid full RSS or Atom URL.'
                  }
                  return undefined
                },
              }}
            >
              {(field) => (
                <div className="space-y-1.5">
                  <label htmlFor="rss-url" className="block text-sm font-medium text-ink">
                    RSS or Atom link
                  </label>
                  <input
                    id="rss-url"
                    type="password"
                    inputMode="url"
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(e) => field.handleChange(e.target.value)}
                    placeholder="https://tracker.example/rss/..."
                    maxLength={4096}
                    autoComplete="off"
                    spellCheck={false}
                    aria-invalid={field.state.meta.errors.length > 0}
                    className="h-11 w-full rounded-xl border border-white/10 bg-canvas px-3.5 font-mono text-sm text-ink placeholder:font-sans placeholder:text-ink-muted focus:border-accent/70 focus:outline-none"
                  />
                  <p className="text-xs text-ink-muted">
                    Give feeds from the same tracker the same name to filter them together.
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

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={addMutation.isPending}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-accent px-4 text-sm font-semibold text-accent-ink transition-colors hover:bg-accent-hover disabled:opacity-50"
              >
                {addMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Plus className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{addMutation.isPending ? 'Checking feed…' : 'Add feed'}</span>
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-3">
            {serverError ? (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-xl border border-danger-border bg-danger-bg px-3.5 py-2.5 text-sm text-danger-ink"
              >
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{serverError}</span>
              </div>
            ) : null}

            {sourcesLoading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-sm text-ink-muted">
                <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
                <span>Loading saved feeds…</span>
              </div>
            ) : sources.length === 0 ? (
              <div className="flex flex-col items-center py-8 text-center">
                <Rss className="h-6 w-6 text-ink-muted/60" aria-hidden="true" />
                <p className="mt-2 text-sm text-ink-muted">No saved feeds yet.</p>
              </div>
            ) : (
              <ul aria-label="Saved feeds" className="divide-y divide-white/[0.07]">
                {sources.map((source) => (
                  <li
                    key={source.id}
                    className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-ink">{source.name}</p>
                      {source.host && source.host !== source.name ? (
                        <p className="truncate font-mono text-xs text-ink-muted">{source.host}</p>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      disabled={deleteMutation.isPending}
                      onClick={() => handleRemove(source)}
                      aria-label={`Remove ${source.name} feed`}
                      className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-danger-border bg-danger-bg px-3 text-xs font-semibold text-danger-ink transition-colors hover:bg-[#491d21] disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Remove</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
