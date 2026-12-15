// "Lost access?" on the sign-in screen: a forgotten password. There is one profile and one
// password, and nothing is ever sent by e-mail, so the way back is the server's own command,
// run by whoever runs the server (api/recover.js). It sets a new password and signs out every
// browser and phone.
import { useUI } from '../store/useUI.ts'
import { t } from '@forklift/core/i18n'
import { Button } from './ui.tsx'

export function LostAccessSheet({ close }: { close: () => void }) {
  return (
    <>
      <h3>{t('Lost access?')}</h3>
      <div className="muted small" style={{ marginBottom: 14, lineHeight: 1.5 }}>
        {t('No panic: your training is safe on the server. Set a new password on the server with this command:')}
      </div>
      <pre className="small" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', marginBottom: 14 }}>
        docker compose exec api node recover.js
      </pre>
      <div className="small muted" style={{ marginBottom: 18, lineHeight: 1.5 }}>
        {t('Every browser and phone is signed out. Sign in again with the new password.')}
      </div>
      <Button variant="ghost" className="dim" onClick={close}>
        {t('Done')}
      </Button>
    </>
  )
}

export const openLostAccess = () => useUI.getState().openSheet((close: () => void) => <LostAccessSheet close={close} />)
