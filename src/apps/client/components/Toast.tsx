import { useUI } from '../store/useUI.ts'
import Icon from './Icon.tsx'
import { t } from '@forklift/core/i18n'

// The one toast. Mostly text; with an action (the Undo after a set is removed) it carries a button
// at its end, stays longer and holds still while a finger or the mouse rests on it. Its × sends it
// away at once: five seconds of Undo over the set list is long when you did mean to delete. The ×
// sits at the start, the far end from Undo, so a thumb aiming for one never lands on the other.
export default function Toast() {
  const msg = useUI(s => s.toastMsg)
  const action = useUI(s => s.toastAction)
  // oxlint-disable-next-line react/hooks -- the store's actions, read once; not a hook call
  const { pauseToast, resumeToast, runToastAction, dismissToast } = useUI.getState()
  const live = !!(msg && action)
  return (
    <div
      id="toast"
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a live region over the page, not a form result
      role="status"
      className={
        (msg ? 'show' : '') +
        (live ? ' has-action' : '') +
        (action?.more ? ' two' : '') +
        (action?.top ? ' at-top' : '')
      }
      onPointerEnter={live ? pauseToast : undefined}
      onPointerDown={live ? pauseToast : undefined}
      onPointerLeave={live ? resumeToast : undefined}
      onPointerCancel={live ? resumeToast : undefined}
      onPointerUp={
        live
          ? e => {
              if (e.pointerType !== 'mouse') resumeToast()
            }
          : undefined
      }
    >
      {live && (
        <button type="button" className="toast-x" aria-label={t('Close')} onClick={dismissToast}>
          <Icon name="xmark" />
        </button>
      )}
      <span className="toast-msg">{msg}</span>
      {live && (
        <button type="button" className="toast-act" key={action.id} onClick={() => runToastAction()}>
          <Icon name={action.icon ?? 'undo'} />
          {action.label}
        </button>
      )}
      {live && action.more && (
        <button type="button" className="toast-act" onClick={() => runToastAction(true)}>
          <Icon name={action.more.icon} />
          {action.more.label}
        </button>
      )}
    </div>
  )
}
