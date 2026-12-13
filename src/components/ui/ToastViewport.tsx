import { useStore } from '@tanstack/react-store'
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react'
import { dismissToast, uiStore } from '../../lib/ui-store'

export function ToastViewport() {
  const toasts = useStore(uiStore, (state) => state.toasts)
  if (toasts.length === 0) return null

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="pointer-events-none fixed inset-x-0 bottom-5 z-50 flex flex-col items-center gap-2 px-4"
    >
      {toasts.map((toast) => {
        const toneClasses =
          toast.tone === 'error'
            ? 'border-danger-border bg-danger-bg text-danger-ink'
            : toast.tone === 'info'
              ? 'border-theatrical-border bg-theatrical-bg text-theatrical-ink'
              : 'border-released-border bg-released-bg text-released-ink'

        return (
          <div
            key={toast.id}
            role="status"
            className={`pointer-events-auto flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm font-medium shadow-xl shadow-black/60 backdrop-blur-md ${toneClasses}`}
          >
            {toast.tone === 'error' ? (
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : toast.tone === 'info' ? (
              <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>{toast.message}</span>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss notification"
              className="ml-1 rounded-md p-1 opacity-75 transition-opacity hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )
      })}
    </div>
  )
}
