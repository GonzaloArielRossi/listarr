import { useStore } from '@tanstack/react-store'
import { AlertTriangle } from 'lucide-react'
import { closeConfirmDialog, uiStore } from '../lib/ui-store'
import { Modal } from './ui/Modal'

export function ConfirmModal() {
  const dialog = useStore(uiStore, (s) => s.confirmDialog)

  const handleConfirm = async () => {
    const action = dialog?.onConfirm
    closeConfirmDialog()
    if (action) {
      await action()
    }
  }

  return (
    <Modal
      open={Boolean(dialog)}
      onClose={closeConfirmDialog}
      title={dialog?.title || 'Confirm action'}
      size="sm"
    >
      <div className="space-y-5">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-danger-border bg-danger-bg text-danger-ink">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          </span>
          <p className="text-sm leading-relaxed text-ink-secondary">{dialog?.detail}</p>
        </div>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={closeConfirmDialog}
            autoFocus
            className="inline-flex h-10 items-center rounded-xl border border-white/10 bg-surface-elevated px-4 text-sm font-medium text-ink-secondary transition-colors hover:bg-surface-hover hover:text-ink"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className="inline-flex h-10 items-center rounded-xl border border-danger-border bg-danger-bg px-4 text-sm font-semibold text-danger-ink transition-colors hover:bg-[#491d21]"
          >
            {dialog?.confirmLabel || 'Confirm'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
