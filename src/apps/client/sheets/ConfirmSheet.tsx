import { t } from '@forklift/core/i18n'
import { Button } from '../components/ui.tsx'
import type { ReactNode } from 'react'
import { useUI } from '../store/useUI.ts'

export interface ConfirmOpts {
  title?: ReactNode
  message?: ReactNode
  confirmText?: ReactNode
  cancelText?: ReactNode
  danger?: boolean
  noCancel?: boolean
  locked?: boolean
  /** May be async: the dialog closes first and does not wait for it. */
  onConfirm?: () => unknown
  onCancel?: () => void
}

/* ============================ custom confirm dialog ============================ */
// `noCancel`: one button only, for an explainer that must lead straight to the phone's own
// permission dialog (App Review 5.1.1(iv)); pass `locked` with it so the sheet can't be swiped away.
function ConfirmDialog({
  title,
  message,
  confirmText,
  cancelText,
  danger,
  noCancel,
  onConfirm,
  onCancel,
  close
}: ConfirmOpts & { close: () => void }) {
  return (
    <div style={{ textAlign: 'center', padding: '4px 0' }}>
      {title && <h3 style={{ marginBottom: 8 }}>{title}</h3>}
      <div className="muted" style={{ marginBottom: 18, lineHeight: 1.5 }}>
        {message}
      </div>
      <button
        className={'btn ' + (danger ? 'danger' : 'primary')}
        onClick={() => {
          close()
          void onConfirm?.()
        }}
      >
        {confirmText || t('Confirm')}
      </button>
      {!noCancel && (
        <>
          <div style={{ height: 8 }} />
          <Button
            variant="ghost"
            className="dim"
            onClick={() => {
              close()
              onCancel && onCancel()
            }}
          >
            {cancelText || t('Cancel')}
          </Button>
        </>
      )}
    </div>
  )
}

// Themed replacement for window.confirm — callback-based (no blocking).
export function confirmSheet(opts: ConfirmOpts) {
  return useUI.getState().openSheet(close => <ConfirmDialog {...opts} close={close} />, {
    kind: 'center',
    ...(opts.locked ? { locked: true } : {})
  })
}
