// Settings → Reminders → Sounds (Android app, v1.4.5): which sound each kind of reminder rings
// with (lib/reminder-sounds.js). The phone's default, silence, one of the phone's own sounds from
// the system picker or the timer's built-in tones. Tap one to hear it.
import { useEffect, useState } from 'react'
import { useStore } from '../store/useStore.js'
import { useUI } from '../store/useUI.js'
import { t } from '../lib/i18n.js'
import { unlock, chime } from '../lib/sound.js'
import { REST_SOUND_IDS } from '../lib/rest-sounds.ts'
import {
  reminderSoundOf,
  setReminderSound,
  reminderSoundsBuilt,
  pickPhoneSound,
  previewPhoneSound
} from '../lib/reminder-sounds.js'
import { Section, Row, Button } from './ui.tsx'
import type { State } from '../types/model.ts'

// The same English keys as Settings → Timer alerts → Sound, so they are translated already.
type ReminderKind = 'workout' | 'checkin'
/** A reminder's sound (lib/reminder-sounds.js); null is the phone's default. */
interface SoundChoice {
  tone: string
  uri?: string
  name?: string
}

// lib/reminder-sounds.js's phone-sound calls, with the uri its defaults hide from the types.
const previewSound = previewPhoneSound as (uri: string | null) => void
const pickSound = pickPhoneSound as (uri: string | null | undefined) => Promise<{ uri: string; name: string } | null>

const TONE_LABEL: Record<string, string | undefined> = {
  chime: 'Chime (louder)',
  classic: 'Classic beeps',
  bell: 'Bell',
  beep: 'Beep-beep',
  whistle: 'Whistle',
  soft: 'Soft'
}
const KIND_COPY: Record<ReminderKind, () => [string, string]> = {
  workout: () => [t('Workout reminders'), t('Workout days and the nudge when one slips by.')],
  checkin: () => [t('Check-in reminders'), t('Weigh-ins, measurements and progress photos.')]
}

/** The name of a choice, as the row shows it. */
export function choiceName(_S: State, c: SoundChoice | null): string {
  if (!c) return t('Phone default')
  if (c.tone === 'none') return t('Silent')
  if (c.tone === 'sys') return c.name || t('Phone sound')
  return t(TONE_LABEL[c.tone] ?? 'Chime (louder)')
}

/** Plays a choice the way the reminder will. */
function hear(_S: State, c: SoundChoice | null) {
  if (!c || c.tone === 'sys') {
    previewSound(c?.uri || null)
    return
  }
  if (c.tone === 'none') return
  unlock(true)
  chime(true, c.tone)
}

export function ReminderSoundSheet({ kind, close }: { kind: ReminderKind; close: () => void }) {
  const S = useStore(s => s.S)
  const cur = reminderSoundOf(S, kind) as SoundChoice | null
  const set = (c: SoundChoice | null) => {
    useStore.getState().update((s: State) => {
      setReminderSound(s, kind, c)
    })
    hear(useStore.getState().S, c)
  }
  const is = (tone: string | null) => (cur ? cur.tone === tone : tone === null)
  const phone = async () => {
    const p = await pickSound(cur?.tone === 'sys' ? cur.uri : null)
    if (p) set({ tone: 'sys', uri: p.uri, name: p.name })
  }
  const row = (key: string, title: string, tone: string | null, onClick: () => void, subtitle?: string | null) => (
    <Row
      key={key}
      icon={is(tone) ? 'speaker' : 'play'}
      iconTint="var(--red)"
      title={title}
      subtitle={subtitle ?? undefined}
      accessory={is(tone) ? 'check' : 'none'}
      onClick={onClick}
    />
  )
  return (
    <>
      <h3>{KIND_COPY[kind]()[0]}</h3>
      <div className="muted small" style={{ marginBottom: 12 }}>
        {t('Tap one to hear it. It rings even with the app closed.')}
      </div>
      <Section>
        {row('default', t('Phone default'), null, () => set(null), t('Whatever your phone uses for notifications.'))}
        {row(
          'sys',
          t('Pick a phone sound…'),
          'sys',
          () => void phone(),
          cur?.tone === 'sys' ? cur.name || null : t('Any of the sounds on your phone.')
        )}
        {row('none', t('Silent'), 'none', () => set({ tone: 'none' }), t('Shows up, keeps quiet.'))}
      </Section>
      <Section title={t('ForkLift sounds')}>
        {REST_SOUND_IDS.map((id: string) => row(id, t(TONE_LABEL[id] ?? id), id, () => set({ tone: id })))}
      </Section>
      <div style={{ height: 14 }} />
      <Button variant="primary" onClick={close}>
        {t('Done')}
      </Button>
    </>
  )
}
const soundSheet = (kind: ReminderKind) =>
  useUI.getState().openSheet((close: () => void) => <ReminderSoundSheet kind={kind} close={close} />)

/** The section on the Reminders page; only where the phone can do it (the Android app). */
export default function ReminderSounds({ built = null }: { built?: boolean | null }) {
  const S = useStore(s => s.S)
  const [ok, setOk] = useState<boolean | null>(built)
  useEffect(() => {
    if (built == null)
      reminderSoundsBuilt().then(
        (v: boolean) => setOk(v),
        () => setOk(false)
      )
  }, [built])
  if (!ok) return null
  const kinds: ReminderKind[] = ['workout', 'checkin']
  return (
    <Section
      title={t('Sounds')}
      footer={t('Each reminder can sound different, so you know which one it is before you look.')}
    >
      {kinds.map(k => (
        <Row
          key={k}
          icon="bell"
          iconTint="var(--red)"
          title={KIND_COPY[k]()[0]}
          subtitle={KIND_COPY[k]()[1]}
          value={choiceName(S, reminderSoundOf(S, k))}
          accessory="chevron"
          onClick={() => soundSheet(k)}
        />
      ))}
    </Section>
  )
}
