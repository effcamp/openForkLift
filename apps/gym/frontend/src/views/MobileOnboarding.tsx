// Mobile build only: the phone is not paired with a server yet (first launch, or after
// Disconnect), so it connects to one. See lib/remote.js for the sign-in this hands off to.
import { useState, useRef, useEffect, type CSSProperties, type SyntheticEvent } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { openLostAccess } from '../components/LostAccess.tsx'
import { MIN_PASSWORD, passwordError } from '../components/PasswordAuth.tsx'
import { t } from '../lib/i18n.ts'
import BrandLogo from '../components/BrandLogo.tsx'
import LanguageChip from '../components/LanguageChip.tsx'
import { Button } from '../components/ui.tsx'
import { askAddDeviceData } from '../sheets.jsx'
import { normalizeServerUrl } from '../lib/remote.js'
import { loadCfAccess, saveCfAccess } from '../lib/cf-access.ts'
import { useSheetKeyboard } from '../lib/use-sheet-keyboard.ts'

// A plain http:// server works only in a debug APK (a release APK is https only: lib/remote.js
// httpsRequired). There, whatever the app sends, the password and then its token, crosses the
// network readable. Said once under the field, not in the way: on a home
// network that is often a fine trade. localhost is the phone itself and needs no warning.
export function plainHttp(raw: unknown) {
  const base = /^\s*http:\/\//i.test(String(raw || '')) ? normalizeServerUrl(raw) : null
  if (!base) return false
  const host = new URL(base).hostname
  return !/^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i.test(host)
}

// The sheet's slide-up (index.css @keyframes sheetup, .34s) plus a frame: a field focused before
// it lands has the keyboard reveal it at a position the sheet is about to leave.
export const SHEET_SETTLE_MS = 400

// `server`: the address the token is most likely for (the one being typed into ConnectSheet).
const openCfAccess = (server?: string) =>
  useUI.getState().openSheet((close: () => void) => <CfAccessSheet close={close} server={server} />)

// A server behind Cloudflare Access (lib/cf-access.ts): the service token that lets this phone
// through, entered before signing in because the sign-in request has to get through as well. It is
// saved with the address of its server and only ever sent there, so the sheet asks for that
// address too and says it: a stored token shows the server it belongs to, not `server`.
export function CfAccessSheet({ close, server = '' }: { close: () => void; server?: string }) {
  const [addr, setAddr] = useState(typeof server === 'string' ? server : '')
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [had, setHad] = useState(false)
  const [busy, setBusy] = useState(false)
  const addrRef = useRef<HTMLInputElement>(null)
  const onFocus = useSheetKeyboard(addrRef, true, { reveal: true })
  const origin = normalizeServerUrl(addr)
  useEffect(() => {
    loadCfAccess().then(c => {
      if (c && !('unreadable' in c)) {
        setClientId(c.clientId ?? '')
        setClientSecret(c.clientSecret ?? '')
        setHad(true)
        if (c.origin) setAddr(c.origin)
      }
    })
  }, [])
  const save = async (id: string, secret: string) => {
    if (!!id.trim() !== !!secret.trim()) {
      useUI.getState().toast(t('Enter both the Client ID and the Client Secret'))
      return
    }
    if (id.trim() && !origin) {
      useUI.getState().toast(t('Enter the address of the server this token is for'))
      return
    }
    setBusy(true)
    try {
      const saved = await saveCfAccess({ clientId: id, clientSecret: secret, server: origin })
      close()
      useUI.getState().toast(saved ? t('Saved') : t('Removed'))
    } catch (e) {
      useUI.getState().toast((e as Error).message || t('Could not save'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="kb-lift">
      <h3>{t('Cloudflare Access')}</h3>
      <div className="muted small" style={{ marginBottom: 14 }}>
        {t(
          'Only if your server is behind Cloudflare Access: the service token this phone sends with every request to it. Kept in this phone’s secure storage.'
        )}
      </div>
      <input
        ref={addrRef}
        className="input"
        placeholder={t('Server address (e.g. gym.example.com)')}
        value={addr}
        aria-label={t('Server address (e.g. gym.example.com)')}
        onFocus={onFocus}
        onChange={e => setAddr(e.target.value)}
        autoCapitalize="none"
        autoCorrect="off"
        inputMode="url"
      />
      {origin && (
        <div className="dim small" role="note" style={{ marginTop: 8, lineHeight: 1.45, overflowWrap: 'anywhere' }}>
          {t('Sent only to {0}, never to another server.', new URL(origin).host)}
        </div>
      )}
      <div style={{ height: 10 }} />
      <input
        className="input"
        placeholder="CF-Access-Client-Id"
        value={clientId}
        onFocus={onFocus}
        onChange={e => setClientId(e.target.value)}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
      />
      <div style={{ height: 10 }} />
      <input
        className="input"
        type="password"
        placeholder="CF-Access-Client-Secret"
        value={clientSecret}
        onFocus={onFocus}
        onChange={e => setClientSecret(e.target.value)}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        autoComplete="off"
      />
      <div style={{ height: 12 }} />
      <Button variant="primary" onClick={() => save(clientId, clientSecret)} disabled={busy}>
        {t('Save')}
      </Button>
      {had && (
        <>
          <div style={{ height: 10 }} />
          <Button icon="trash" onClick={() => save('', '')} disabled={busy}>
            {t('Remove')}
          </Button>
        </>
      )}
    </div>
  )
}

// `again`: a phone whose server stopped accepting it (components/ServerSync.tsx pairAgain): the
// address it had is filled in when it still has one, so only the password is left to type, and
// the sheet says that what the phone kept is merged, not replaced. A server with no profile yet
// can have it made from here: a name, and the password typed twice.
export function ConnectSheet({
  close,
  initialUrl = '',
  again = false
}: {
  close: () => void
  initialUrl?: string
  again?: boolean
}) {
  const { connectToServer } = useStore()
  const [url, setUrl] = useState(initialUrl)
  const [password, setPassword] = useState('')
  const [create, setCreate] = useState(false)
  const [name, setName] = useState('')
  const [repeat, setRepeat] = useState('')
  const [busy, setBusy] = useState(false)
  // Why the last try failed, under the fields: a toast is gone in two seconds, too soon to read
  // "the server was reached but refused the app's request" and act on it (#329).
  const [error, setError] = useState('')
  const ref = useRef<HTMLInputElement>(null)
  const pwRef = useRef<HTMLInputElement>(null)
  // The sheet stands on the keyboard and scrolls the focused field into view itself (index.css
  // .kb-lift). The autofocus waits for the sheet to land.
  const onFocus = useSheetKeyboard(ref, true, { reveal: true })
  useEffect(() => {
    const tm = setTimeout(() => (initialUrl ? pwRef : ref).current?.focus(), SHEET_SETTLE_MS)
    return () => clearTimeout(tm)
  }, [])
  const go = async (ev?: SyntheticEvent) => {
    ev?.preventDefault()
    if (busy) return
    const bad = !url.trim()
      ? t('Enter your server address')
      : create && !name.trim()
        ? t('Enter a name')
        : !password
          ? t('Enter your password.')
          : create && [...password].length < MIN_PASSWORD
            ? t('Use at least {0} characters.', MIN_PASSWORD)
            : create && password !== repeat
              ? t('The two passwords are not the same.')
              : null
    if (bad) {
      setError(bad)
      return
    }
    setBusy(true)
    setError('')
    try {
      await connectToServer(url.trim(), password, askAddDeviceData, { name: create ? name.trim() : '' })
      close()
      useUI.getState().toast(t('Connected'))
    } catch (e) {
      const err = e as { data?: { code?: string }; message?: string } | null
      setError(err?.data?.code ? passwordError(e) : err?.message || t('Could not connect'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="kb-lift" onSubmit={go} noValidate>
      <h3>{again ? t('Sign in again') : t('Connect to my server')}</h3>
      <div className="muted small" style={{ marginBottom: 14 }}>
        {again
          ? t('Enter your password. What this phone kept is merged into your account.')
          : t('Enter your ForkLift server’s address and your password.')}
      </div>
      <input
        ref={ref}
        className="input"
        placeholder={t('Server address (e.g. gym.example.com)')}
        value={url}
        onFocus={onFocus}
        onChange={e => setUrl(e.target.value)}
        autoCapitalize="none"
        autoCorrect="off"
        inputMode="url"
      />
      {plainHttp(url) && (
        <div className="dim small" role="note" style={{ marginTop: 8, lineHeight: 1.45 }}>
          {t(
            'Plain http:// isn’t encrypted. Fine on your home network, but use https:// if your server is reachable from the internet.'
          )}
        </div>
      )}
      {create && (
        <>
          <div style={{ height: 10 }} />
          <input
            className="input"
            name="username"
            autoComplete="username"
            placeholder={t('Your name')}
            maxLength={40}
            value={name}
            onFocus={onFocus}
            onChange={e => setName(e.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
        </>
      )}
      <div style={{ height: 10 }} />
      <input
        ref={pwRef}
        className="input"
        type="password"
        name="password"
        autoComplete={create ? 'new-password' : 'current-password'}
        placeholder={t('Password')}
        value={password}
        onFocus={onFocus}
        onChange={e => setPassword(e.target.value)}
      />
      {create && (
        <>
          <div style={{ height: 10 }} />
          <input
            className="input"
            type="password"
            name="new-password-again"
            autoComplete="new-password"
            placeholder={t('Repeat the password')}
            value={repeat}
            onFocus={onFocus}
            onChange={e => setRepeat(e.target.value)}
          />
          <div className="dim small" style={{ marginTop: 6 }}>
            {t('At least {0} characters. A few unrelated words make a good one.', MIN_PASSWORD)}
          </div>
        </>
      )}
      {error && (
        <div
          className="small"
          role="alert"
          style={{ color: 'var(--red)', marginTop: 10, lineHeight: 1.45, overflowWrap: 'anywhere' }}
        >
          {error}
        </div>
      )}
      <div style={{ height: 12 }} />
      <Button type="submit" variant="primary" disabled={busy}>
        {busy ? t('Connecting…') : create ? t('Create profile') : t('Connect')}
      </Button>
      <div style={{ height: 10 }} />
      {!again && (
        <Button
          type="button"
          variant="ghost"
          className="dim"
          onClick={() => {
            setCreate(c => !c)
            setError('')
          }}
          disabled={busy}
        >
          {create ? t('I already have a profile') : t('New server? Create your profile')}
        </Button>
      )}
      <Button type="button" icon="key" onClick={() => openCfAccess(normalizeServerUrl(url) || '')} disabled={busy}>
        {t('Cloudflare Access')}
      </Button>
      <Button type="button" variant="ghost" className="dim" onClick={openLostAccess} disabled={busy}>
        {t('Lost access?')}
      </Button>
    </form>
  )
}

export default function MobileOnboarding() {
  const head = (
    <>
      {/* #1037: the language before anything else, in the corner where it stays out of the way. */}
      <LanguageChip />
      {/* The official lockup (assets/logo), not an icon from the app's set. */}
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
  // ForkLift works with its server (the food screens need it): connecting is the one way in.
  return (
    <div className="narrow" style={wrap}>
      {head}
      <div style={{ height: 24 }} />
      <Button
        variant="primary"
        icon="cloud"
        onClick={() => useUI.getState().openSheet((close: () => void) => <ConnectSheet close={close} />)}
      >
        {t('Connect to my server')}
      </Button>
      <div style={{ height: 18 }} />
      <Button icon="gear" onClick={() => openCfAccess()}>
        {t('Connection settings')}
      </Button>
    </div>
  )
}
