// The sign-in screen of a browser on the server: the owner's password, or, while the server has
// no profile yet, creating it (docs/WAVE2_DESIGN.md, one login).
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { t } from '../lib/i18n.ts'
import { DEMO, REPO } from '../lib/demo.ts'
import { useState, useEffect, type CSSProperties } from 'react'
import BrandLogo from '../components/BrandLogo.tsx'
import LanguageChip from '../components/LanguageChip.tsx'
import { Button } from '../components/ui.tsx'
import { PasswordRegisterForm, openPasswordSignIn } from '../components/PasswordAuth.tsx'
import { openLostAccess } from '../components/LostAccess.tsx'

function RegisterSheet({ close }: { close: () => void }) {
  const [name, setName] = useState('')
  return (
    <>
      <h3>{t('Create your profile')}</h3>
      <div className="muted small" style={{ marginBottom: 14 }}>
        {t('Pick a name and a password. You sign in with both.')}
      </div>
      <PasswordRegisterForm close={close} name={name} setName={setName} />
    </>
  )
}

export default function Login() {
  const { setGuest, loadConfig } = useStore()
  const config = useStore(s => s.config)
  // One profile per server: "Create new profile" only while the server has none yet.
  const canSignUp = config?.signup_open === true
  // Boot already fetched this; retry here only if that attempt failed, so a server whose config
  // arrived late still offers sign-up.
  useEffect(() => {
    void loadConfig()
  }, [loadConfig])
  const register = () => useUI.getState().openSheet((close: () => void) => <RegisterSheet close={close} />)
  const head = (
    <>
      {/* #1037: the language before anything else, in the corner where it stays out of the way. */}
      <LanguageChip />
      <h1 style={{ margin: '0 0 10px', display: 'flex', justifyContent: 'center' }}>
        <BrandLogo size={36} />
      </h1>
    </>
  )
  const wrap: CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
    minHeight: '78vh',
    textAlign: 'center'
  }

  // Demo build: no backend to sign in against — the only way in is the local demo profile.
  if (DEMO)
    return (
      <div className="narrow" style={wrap}>
        {head}
        <div className="muted" style={{ marginBottom: 30 }}>
          {t('Live demo. Everything stays in this browser.')}
        </div>
        <Button variant="primary" icon="play" onClick={() => setGuest(true)}>
          {t('Start the demo')}
        </Button>
        <div className="card small muted" style={{ textAlign: 'start', marginTop: 16 }}>
          {t(
            'This demo runs entirely in your browser on example data. Nothing is sent anywhere. Sign-in and sync across your devices come with the ForkLift server, which you get by self-hosting it.'
          )}
        </div>
        <div className="dim small" style={{ marginTop: 22, lineHeight: 1.6 }}>
          <a href={REPO} target="_blank" rel="noopener">
            {t('Self-host it in a minute →')}
          </a>
        </div>
      </div>
    )

  return (
    <div className="narrow" style={wrap}>
      {head}
      <div className="muted" style={{ marginBottom: 34 }}>
        {t('Your workouts. Your weights. Your profile.')}
      </div>
      {canSignUp ? (
        <Button variant="primary" icon="plusCircle" onClick={register}>
          {t('Create your profile')}
        </Button>
      ) : (
        <Button variant="primary" icon="key" onClick={() => openPasswordSignIn()}>
          {t('Sign in')}
        </Button>
      )}
      <div style={{ height: 10 }} />
      {!canSignUp && (
        <Button variant="ghost" className="dim" onClick={openLostAccess}>
          {t('Lost access?')}
        </Button>
      )}
    </div>
  )
}
