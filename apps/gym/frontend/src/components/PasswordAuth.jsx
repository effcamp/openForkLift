// Signing in with the owner's password (docs/WAVE2_DESIGN.md, one login): the browser's sign-in
// sheet, the form that creates the server's one profile, and the Settings rows for the password
// and for the browsers and phones signed in. The rules are the server's (the password block in
// api/server.js, api/sessions.js); this only words them.
import { useEffect, useRef, useState } from 'react'
import { useStore, hasData } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.ts'
import { dateLocale } from '../lib/i18n-core.ts'
import { fmtAgo } from '../lib/format.js'
import { api, passwordLogin, passwordRegister } from '../lib/api.ts'
import { askAddDeviceData, confirmSheet } from '../sheets.jsx'
import { Row, Button } from './ui.tsx'

// The server's floor (api/password.js MIN_LENGTH), checked here first so the common mistake is
// answered without a round trip. The server still decides.
export const MIN_PASSWORD = 10

const ui = () => useUI.getState()
const toast = m => ui().toast(m)
const length = s => [...String(s || '')].length
const errStyle = { color: 'var(--red)', marginTop: 10 }

// "in 5 minutes" in the UI language, for how long a pause (429, Retry-After) still lasts.
function fmtIn(sec) {
  const [n, unit] = sec < 60 ? [Math.max(1, Math.round(sec)), 'second'] : sec < 3600 ? [Math.ceil(sec / 60), 'minute'] : [Math.ceil(sec / 3600), 'hour']
  try { return new Intl.RelativeTimeFormat(dateLocale(), { numeric: 'always' }).format(n, unit) }
  catch { return n + ' ' + unit }
}

// The server's answer in the UI language. Every password route sends a stable `code` beside its
// English message (api/openapi.yaml, Error.code); an answer without one is shown as it came.
export function passwordError(e) {
  const code = e?.data?.code
  if (e?.status === 429 || code === 'locked') return t('Too many attempts. Try again {0}.', fmtIn(e?.data?.retryAfter || 60))
  switch (code) {
    case 'bad-credentials': return t('Wrong password.')
    case 'too-short': return t('Use at least {0} characters.', MIN_PASSWORD)
    case 'too-long': return t('That password is too long.')
    case 'too-common': return t('That password is too easy to guess. Try a longer one, or a few random words strung together.')
    case 'closed': return t('This server already has its profile. Sign in with its password.')
    case 'current-required': case 'current-wrong': return t('Your current password is not right.')
    case 'disabled': return t('This account has been disabled.')
    case 'busy': return t('The server is busy. Try again in a moment.')
  }
  return e?.message || t('Sign-in failed')
}

// Signed in: the same account coming back merges what this device kept for it (adoptProfile).
async function signedIn(u, close) {
  const st = useStore.getState()
  st.setUser(u, { adopt: true })
  close()
  await st.adoptProfile(askAddDeviceData)
  toast(t('Welcome back, {0}', u.name))
}

const field = { autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false }

/* Sign in: the password is all there is to type, as the server has one profile. The name rides
   along hidden so a password manager knows which entry it is. */
export function PasswordSignInSheet({ close }) {
  const name = useStore(s => s.user?.name) || ''
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const ref = useRef(null)
  useEffect(() => { setTimeout(() => ref.current?.focus(), 250) }, [])
  const submit = async ev => {
    ev.preventDefault()
    if (busy) return
    if (!pw) { setErr(t('Enter your password.')); return }
    setBusy(true); setErr(null)
    try { await signedIn(await passwordLogin(pw), close) }
    catch (e) { setErr(passwordError(e)) }
    finally { setBusy(false) }
  }
  return <>
    <h3>{t('Sign in')}</h3>
    <form onSubmit={submit} noValidate>
      <input type="text" name="username" autoComplete="username" value={name} readOnly hidden />
      <input ref={ref} className="input" type="password" name="password" autoComplete="current-password" placeholder={t('Password')}
        value={pw} onChange={e => setPw(e.target.value)} />
      {err && <div className="small" role="alert" style={errStyle}>{err}</div>}
      <div style={{ height: 12 }} />
      <Button type="submit" variant="primary" disabled={busy}>{t('Sign in')}</Button>
    </form>
  </>
}
export const openPasswordSignIn = () => ui().openSheet(close => <PasswordSignInSheet close={close} />)

/* Creating the server's one profile: a name and a password. Only offered while the server has
   none (GET /api/config → signup_open). The name is the caller's state. */
export function PasswordRegisterForm({ close, name, setName }) {
  const [pw, setPw] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const submit = async ev => {
    ev.preventDefault()
    if (busy) return
    const n = name.trim()
    const bad = !n ? t('Enter a name')
      : length(pw) < MIN_PASSWORD ? t('Use at least {0} characters.', MIN_PASSWORD)
      : pw !== again ? t('The two passwords are not the same.')
      : null
    if (bad) { setErr(bad); return }
    setBusy(true); setErr(null)
    try {
      const u = await passwordRegister(n, pw)
      const st = useStore.getState()
      st.setUser(u); close()
      if (hasData(useStore.getState().S)) { await st.pushState(); toast(t('Profile created, and this device’s data moved into it')) }
      else { await st.pullState(); toast(t('Welcome, {0}', u.name)) }
    } catch (e) { setErr(passwordError(e)) }
    finally { setBusy(false) }
  }
  return <form onSubmit={submit} noValidate>
    <input className="input" name="username" autoComplete="username" placeholder={t('Your name')} maxLength={40}
      value={name} onChange={e => setName(e.target.value)} {...field} />
    <div style={{ height: 10 }} />
    <input className="input" type="password" name="new-password" autoComplete="new-password" placeholder={t('Password')}
      value={pw} onChange={e => setPw(e.target.value)} />
    <div style={{ height: 10 }} />
    <input className="input" type="password" name="new-password-again" autoComplete="new-password" placeholder={t('Repeat the password')}
      value={again} onChange={e => setAgain(e.target.value)} />
    <div className="dim small" style={{ marginTop: 6 }}>{t('At least {0} characters. A few unrelated words make a good one.', MIN_PASSWORD)}</div>
    {err && <div className="small" role="alert" style={errStyle}>{err}</div>}
    <div style={{ height: 12 }} />
    <Button type="submit" variant="primary" disabled={busy}>{t('Create profile')}</Button>
  </form>
}

function PasswordRegisterSheet({ close }) {
  const [name, setName] = useState('')
  return <>
    <h3>{t('Create your profile')}</h3>
    <div className="muted small" style={{ marginBottom: 14 }}>{t('Pick a name and a password. You sign in with both.')}</div>
    <PasswordRegisterForm close={close} name={name} setName={setName} />
  </>
}
export const openPasswordRegister = () => ui().openSheet(close => <PasswordRegisterSheet close={close} />)

/* Settings' account rows read the server as the screen opens. One that found the server down
   asks again whenever the store hears from the server, until it gets an answer. A refusal is an
   answer: asking again would only get the same one. */
export const notReached = e => e?.status == null || e.status >= 500
export function useAgainOnceReached(unreached, load) {
  const reachedAt = useStore(s => s.sync?.lastSynced)
  useEffect(() => { if (unreached) load() }, [reachedAt])
}

/* ------------------------------------------------------------------- Settings -------------
   Settings → Account → Password. A change needs the current password, and ends every other
   browser and phone, which the sheet says before anyone taps. */
export function PasswordRow() {
  const [st, setSt] = useState(null)   // GET /api/account/password
  const [unreached, setUnreached] = useState(false)
  const load = () => api('/api/account/password').then(r => { setSt(r); setUnreached(false) }).catch(e => setUnreached(notReached(e)))
  useEffect(() => { load() }, [])
  useAgainOnceReached(unreached, load)
  if (!st) return null
  return <Row icon="key" iconTint="var(--orange)" title={t('Change password')}
    subtitle={st.setAt ? t('Last changed {0}', fmtAgo(Date.parse(st.setAt))) : null} accessory="chevron"
    onClick={() => ui().openSheet(close => <PasswordSheet status={st} close={close} done={load} />)} />
}

export function PasswordSheet({ status, close, done }) {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const save = async ev => {
    ev.preventDefault()
    if (busy) return
    const bad = !current ? t('Enter your password.')
      : length(next) < MIN_PASSWORD ? t('Use at least {0} characters.', MIN_PASSWORD)
      : next !== again ? t('The two passwords are not the same.')
      : null
    if (bad) { setErr(bad); return }
    setBusy(true); setErr(null)
    try {
      await api('/api/account/password', { method: 'POST', body: JSON.stringify({ current, next }) })
      close(); done()
      toast(t('Password saved. You’re now signed out everywhere else.'))
    } catch (e) { setErr(passwordError(e)) }
    finally { setBusy(false) }
  }
  return <>
    <h3>{t('Change password')}</h3>
    <div className="muted small" style={{ marginBottom: 14 }}>{t('Saving signs out every other browser and phone. Sign in there again with the new password.')}</div>
    <form onSubmit={save} noValidate>
      {/* Tells a password manager which account the new password belongs to. */}
      <input type="text" name="username" autoComplete="username" value={status.name} readOnly hidden />
      <input className="input" type="password" name="current-password" autoComplete="current-password" placeholder={t('Current password')}
        value={current} onChange={e => setCurrent(e.target.value)} />
      <div style={{ height: 10 }} />
      <input className="input" type="password" name="new-password" autoComplete="new-password" placeholder={t('New password')}
        value={next} onChange={e => setNext(e.target.value)} />
      <div style={{ height: 10 }} />
      <input className="input" type="password" name="new-password-again" autoComplete="new-password" placeholder={t('Repeat the password')}
        value={again} onChange={e => setAgain(e.target.value)} />
      <div className="dim small" style={{ marginTop: 6 }}>{t('At least {0} characters. A few unrelated words make a good one.', MIN_PASSWORD)}</div>
      {err && <div className="small" role="alert" style={errStyle}>{err}</div>}
      <div style={{ height: 12 }} />
      <Button type="submit" variant="primary" disabled={busy}>{t('Save')}</Button>
    </form>
  </>
}

/* Settings → Account → Signed-in devices: every browser and phone with a session or a device
   token (GET /api/sessions), newest use first, and taking one away. */
export function SessionsRow() {
  return <Row icon="phoneScreen" iconTint="var(--blue)" title={t('Signed-in devices')} accessory="chevron"
    onClick={() => ui().openSheet(close => <SessionsSheet close={close} />)} />
}

export function SessionsSheet({ close }) {
  const [list, setList] = useState(null)
  const [err, setErr] = useState(null)
  const load = () => api('/api/sessions').then(r => { setList(r.sessions || []); setErr(null) }).catch(e => setErr(e?.message || t('Something went wrong. Try again.')))
  useEffect(() => { load() }, [])
  const revoke = s => confirmSheet({
    title: t('Sign out “{0}”?', s.label || t('Browser')),
    message: t('It has to sign in again with the password.'),
    confirmText: t('Sign out'), danger: true,
    onConfirm: async () => {
      try { await api('/api/sessions/revoke', { method: 'POST', body: JSON.stringify({ id: s.id }) }); toast(t('Signed out')); load() }
      catch (e) { toast(e?.message || t('Something went wrong. Try again.')) }
    },
  })
  return <>
    <h3>{t('Signed-in devices')}</h3>
    {err && <div className="small" role="alert" style={errStyle}>{err}</div>}
    {!list && !err && <div className="muted small">{t('Loading…')}</div>}
    {list && list.map(s => <Row key={s.id} icon={s.kind === 'device' ? 'phoneScreen' : 'globe'} iconTint="var(--blue)"
      title={s.label || (s.kind === 'device' ? t('Phone') : t('Browser'))}
      subtitle={s.current ? t('This device') : t('Last used {0}', fmtAgo(s.lastUsed || s.created))}
      accessory={s.current ? 'none' : 'chevron'} onClick={s.current ? undefined : () => revoke(s)} />)}
    <div style={{ height: 12 }} />
    <Button variant="ghost" className="dim" onClick={close}>{t('Close')}</Button>
  </>
}

/* Settings → Account → Recent sign-ins: the account's last 20 sign-in events (GET /api/signins),
   newest first, in this device's time zone. The address shows only when the server records one
   (AUDIT_IP). */
const SIGNIN_WORDS = {
  'auth.password.ok': () => t('Signed in'),
  'auth.register.ok': () => t('Account created'),
  'auth.password.change': () => t('Password changed'),
  'server.password.reset': () => t('Password reset on the server'),
  'auth.logout': () => t('Signed out'),
  'auth.logout.all': () => t('Signed out everywhere'),
  'auth.session.revoke': () => t('Signed out from Settings'),
  'auth.device.idle': () => t('Signed out after a long time unused'),
}
// Wrong passwords in a row come as one entry: `n` of them, `locked` once they paused sign-in.
export const signInWords = r => {
  if (r.ev === 'auth.password.fail' || r.ev === 'auth.proof.fail') {
    const n = r.n || 1
    if (r.locked) return n > 1 ? t('Wrong password {0} times, then sign-in paused', n) : t('Wrong password, then sign-in paused')
    return n > 1 ? t('Wrong password {0} times', n) : t('Wrong password')
  }
  return (SIGNIN_WORDS[r.ev] || (() => r.ev))()
}
const fmtWhen = ts => {
  try { return new Intl.DateTimeFormat(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(ts) }
  catch { return new Date(ts).toLocaleString() }
}
export const signInDetail = r => [r.label || (r.kind === 'server' ? '' : r.kind === 'device' ? t('Phone') : t('Browser')), fmtWhen(r.ts), r.ip].filter(Boolean).join(' · ')
const signInIcon = r => (!r.ok ? 'shield' : r.kind === 'server' ? 'key' : r.kind === 'device' ? 'phoneScreen' : 'globe')

export function SignInsRow() {
  return <Row icon="history" iconTint="var(--blue)" title={t('Recent sign-ins')} accessory="chevron"
    onClick={() => ui().openSheet(close => <SignInsSheet close={close} />)} />
}

export function SignInsSheet({ close }) {
  const [list, setList] = useState(null)
  const [err, setErr] = useState(null)
  useEffect(() => {
    api('/api/signins').then(r => setList(r.signins || [])).catch(e => setErr(e?.message || t('Something went wrong. Try again.')))
  }, [])
  return <>
    <h3>{t('Recent sign-ins')}</h3>
    {err && <div className="small" role="alert" style={errStyle}>{err}</div>}
    {!list && !err && <div className="muted small">{t('Loading…')}</div>}
    {list && !list.length && <div className="muted small">{t('No sign-ins yet.')}</div>}
    {list && list.map((r, i) => <Row key={r.ts + ':' + i} icon={signInIcon(r)}
      iconTint={r.ok ? 'var(--blue)' : 'var(--red)'} title={signInWords(r)} subtitle={signInDetail(r)} />)}
    <div style={{ height: 12 }} />
    <Button variant="ghost" className="dim" onClick={close}>{t('Close')}</Button>
  </>
}
