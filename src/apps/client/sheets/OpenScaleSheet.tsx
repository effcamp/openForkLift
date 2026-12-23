// openScale's history, brought in once: may ForkLift read it, whose is it, what would come, and only then
// the yes. Opened from Settings → Your scale. What is the same as what is here is core/scale-log.ts.
import { useCallback, useEffect, useState } from 'react'
import { dateLocale, t, tn, tnf } from '@forklift/core/i18n'
import { fmtDate } from '@forklift/core/format'
import { dayOf } from '@forklift/core/time'
import type { ScaleWeighIn, TakenIn } from '@forklift/core/scale-log'
import { openAppSettings } from '../lib/app-settings.ts'
import {
  allowOpenScale,
  fromOpenScale,
  openScaleHistory,
  openScaleStatus,
  openScaleUsers,
  type FromOpenScale,
  type OpenScaleStatus,
  type OpenScaleUser
} from '../lib/openscale.ts'
import { importWeighIns, previewImport, undoWeighIns, type WeighInPlace } from '../lib/weigh-in-place.ts'
import { Button, Row, Section } from '../components/ui.tsx'
import { ui } from './shared.ts'
import '../components/scale.css'

type Step =
  | { is: 'wait' }
  | { is: 'allow'; blocked: boolean }
  | { is: 'who'; users: OpenScaleUser[] }
  | { is: 'look'; from: FromOpenScale; would: TakenIn; users: OpenScaleUser[] }
  | { is: 'done'; did: TakenIn }
  | { is: 'undone' }
  | { is: 'stuck'; why: string }

const count = (n: number) => n.toLocaleString(dateLocale())
const weighIns = (n: number) => tnf('{0} weigh-in', '{0} weigh-ins', n, count(n))
const span = (all: readonly ScaleWeighIn[]): string => {
  const [a, b] = [all[0], all.at(-1)]
  if (!a || !b) return ''
  const [from, to] = [fmtDate(dayOf(a.t), true, true), fmtDate(dayOf(b.t), true, true)]
  return from === to ? from : t('{0} to {1}', from, to)
}
const codeOf = (e: unknown): unknown => (e as { code?: unknown } | null)?.code
function why(e: unknown): string {
  const code = codeOf(e)
  if (code === 'missing') return t('openScale is not on this phone any more.')
  if (code === 'old') return t('This openScale is too old to be read. Update it, then try again.')
  return t('openScale did not answer. Open it once, then try again.')
}

function OpenScale({ place, close }: { place: WeighInPlace; close: () => void }) {
  const [step, setStep] = useState<Step>({ is: 'wait' })
  const [busy, setBusy] = useState(false)

  const look = useCallback(
    async (user: OpenScaleUser, users: OpenScaleUser[]) => {
      setStep({ is: 'wait' })
      const from = fromOpenScale(await openScaleHistory(user.id))
      setStep({ is: 'look', from, would: previewImport(place, from.weighIns), users })
    },
    [place]
  )
  const begin = useCallback(
    async (s: OpenScaleStatus) => {
      if (!s.there) throw Object.assign(new Error('gone'), { code: 'missing' })
      if (s.permission !== 'granted') {
        setStep({ is: 'allow', blocked: s.permission === 'blocked' })
        return
      }
      const users = await openScaleUsers()
      const [only] = users
      if (only && users.length === 1) await look(only, users)
      else if (only) setStep({ is: 'who', users })
      else setStep({ is: 'stuck', why: t('Nobody is set up in openScale.') })
    },
    [look]
  )
  /** One thing at a time, and what goes wrong is said. */
  const run = useCallback(async (work: () => Promise<void>) => {
    setBusy(true)
    try {
      await work()
    } catch (e) {
      if (codeOf(e) === 'permission') setStep({ is: 'allow', blocked: false })
      else setStep({ is: 'stuck', why: why(e) })
    }
    setBusy(false)
  }, [])
  const start = useCallback(() => run(async () => begin(await openScaleStatus())), [run, begin])
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- the first step is reading, as after each "Try again"
    void start()
  }, [start])
  // Back from the phone's settings, where it may have been allowed.
  const blocked = step.is === 'allow' && step.blocked
  useEffect(() => {
    if (!blocked) return undefined
    const back = () => {
      if (document.visibilityState === 'visible') void start()
    }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [blocked, start])

  const bringIn = (from: FromOpenScale) =>
    run(async () => {
      try {
        setStep({ is: 'done', did: importWeighIns(place, from.weighIns) })
      } catch {
        setStep({ is: 'stuck', why: t('Could not save it. Nothing was brought in.') })
      }
    })
  const undo = (did: TakenIn) => {
    try {
      undoWeighIns(place, [did])
      setStep({ is: 'undone' })
    } catch {
      ui().toast(t('Could not save it'))
    }
  }

  return (
    <div className="openscale">
      <h3>{t('openScale’s history')}</h3>
      {step.is === 'wait' && <output>{t('Reading openScale')}</output>}
      {step.is === 'allow' && (
        <>
          <p>
            {t(
              'ForkLift reads the weigh-ins openScale keeps on this phone. Android’s question is about reading and changing: ForkLift only reads, and openScale stays as it is.'
            )}
          </p>
          {step.blocked ? (
            <>
              <p>
                {t('Android does not ask again. Allow it in the phone’s settings for ForkLift, under Permissions.')}
              </p>
              <Button variant="primary" onClick={() => void openAppSettings()}>
                {t('Open settings')}
              </Button>
            </>
          ) : (
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => void run(async () => begin(await allowOpenScale()))}
            >
              {t('Allow reading')}
            </Button>
          )}
        </>
      )}
      {step.is === 'who' && (
        <Section title={t('Who are you in openScale?')} footer={t('Only this person’s weigh-ins are read.')}>
          {step.users.map(u => (
            <Row
              key={u.id}
              icon="person"
              iconTint="var(--indigo)"
              title={u.name || t('No name')}
              accessory="chevron"
              onClick={() => void run(() => look(u, step.users))}
            />
          ))}
        </Section>
      )}
      {step.is === 'look' && (
        <Look
          {...step}
          busy={busy}
          bringIn={() => void bringIn(step.from)}
          other={step.users.length > 1 ? () => setStep({ is: 'who', users: step.users }) : undefined}
          close={close}
        />
      )}
      {step.is === 'done' && (
        <>
          <output>
            {step.did.added.length > 0
              ? t('Brought in {0}.', weighIns(step.did.added.length))
              : t('Filled in {0}.', weighIns(step.did.completed))}
          </output>
          {place.standIn && (
            <p className="muted">{t('Test build: this is not in your log, and gone when ForkLift closes.')}</p>
          )}
          <div className="openscale-acts">
            <Button onClick={() => undo(step.did)}>{t('Undo')}</Button>
            <Button variant="primary" onClick={close}>
              {t('Done')}
            </Button>
          </div>
        </>
      )}
      {step.is === 'undone' && (
        <>
          <output>{t('Taken back. Your log is as it was before.')}</output>
          <Button onClick={close}>{t('Close')}</Button>
        </>
      )}
      {step.is === 'stuck' && (
        <>
          <output>{step.why}</output>
          <Button disabled={busy} onClick={() => void start()}>
            {t('Try again')}
          </Button>
        </>
      )}
    </div>
  )
}

/** What would come in, before anything does. */
function Look({
  from,
  would,
  busy,
  bringIn,
  other,
  close
}: {
  from: FromOpenScale
  would: TakenIn
  busy: boolean
  bringIn: () => void
  other: (() => void) | undefined
  close: () => void
}) {
  const fresh = would.added.length
  const line = (n: number, title: string, subtitle?: string) =>
    n > 0 && <Row title={title} subtitle={subtitle} value={count(n)} />
  return (
    <>
      {from.weighIns.length === 0 ? (
        <output>{t('openScale has no weigh-ins of this person.')}</output>
      ) : (
        <Section
          title={t('{0} in openScale', weighIns(from.weighIns.length))}
          footer={from.left.length > 0 ? t('Stays in openScale: {0}.', from.left.join(', ')) : undefined}
        >
          {line(fresh, t('New'), span(would.added))}
          {line(would.completed, t('Here already, get more values'))}
          {line(would.known, t('Here already'), t('For instance from Health Connect. They do not come twice.'))}
          {line(would.removed, t('Deleted in ForkLift'), t('They stay deleted.'))}
          {line(from.without + would.refused, t('Without a usable weight'), t('Left out.'))}
        </Section>
      )}
      {fresh + would.completed > 0 ? (
        <Button variant="primary" disabled={busy} onClick={bringIn}>
          {fresh > 0
            ? tnf('Bring in {0} weigh-in', 'Bring in {0} weigh-ins', fresh, count(fresh))
            : tn('Fill in {0} weigh-in', 'Fill in {0} weigh-ins', would.completed)}
        </Button>
      ) : (
        <>
          {from.weighIns.length > 0 && <output>{t('There is nothing new to bring in.')}</output>}
          <Button onClick={close}>{t('Close')}</Button>
        </>
      )}
      {other && (
        <Button variant="ghost" disabled={busy} onClick={other}>
          {t('Somebody else')}
        </Button>
      )}
    </>
  )
}

export const openScaleSheet = (place: WeighInPlace) =>
  ui().openSheet(close => <OpenScale place={place} close={close} />)
