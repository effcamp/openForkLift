// Report a problem (docs/PROBLEM_REPORTS.md): a note, the screen and what happened before it, sent to
// the person's own server. Opened from Settings, the error screen, and the offer that comes up when
// somebody takes a screenshot of the app.
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { useQuery } from '@tanstack/react-query'
import { t } from '@forklift/core/i18n'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { trpc } from '../lib/query.ts'
import { note } from '../lib/trail.ts'
import {
  buildReport,
  captureMoment,
  deviceInfo,
  onScreenshot,
  startReports,
  submitReport,
  type Moment
} from '../lib/problem-report.ts'
import { Button, Row, Section, Switch, TextArea } from './ui.tsx'

const toast = (msg: string) => useUI.getState().toast(msg, { ms: 4000 })

/** A picture the person picked, small enough to send, as base64. */
async function pictureOf(file: File): Promise<string> {
  const { decodeImage, encodeImage } = await import('../lib/media-ingest.ts')
  const pic = await decodeImage(file, file.type)
  try {
    const { blob } = await encodeImage(pic, 2000, 0.8)
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let s = ''
    for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192))
    return btoa(s)
  } finally {
    pic.close()
  }
}
const typeOf = (base64: string) => (base64.startsWith('/9j/') ? 'image/jpeg' : 'image/webp')

function ProblemSheet({ moment, close }: { moment: Moment; close: () => void }) {
  const [text, setText] = useState('')
  const [picture, setPicture] = useState(moment.screenshot)
  const [withPicture, setWithPicture] = useState(true)
  const [info, setInfo] = useState<Record<string, string> | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [busy, setBusy] = useState(false)
  const { data: status } = useQuery(trpc.reports.status.queryOptions())
  const fileRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    void deviceInfo().then(setInfo)
  }, [])

  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      setPicture(await pictureOf(file))
      setWithPicture(true)
    } catch {
      toast(t('That picture could not be read.'))
    }
  }
  const submit = async () => {
    setBusy(true)
    try {
      const m = { ...moment, screenshot: withPicture ? picture : null }
      const went = await submitReport(buildReport(m, info ?? (await deviceInfo()), text))
      close()
      toast(
        went === 'sent'
          ? t('Report sent. Thank you!')
          : t('The server cannot take it right now. It is kept on this device and sent later.')
      )
    } catch {
      setBusy(false)
      toast(t('The report could not be sent.'))
    }
  }

  const details = [
    moment.route,
    ...Object.entries(info ?? {}).map(([k, v]) => `${k}: ${v}`),
    '',
    ...[...moment.trail].reverse()
  ].join('\n')
  return (
    <>
      <h3>{t('Report a problem')}</h3>
      <TextArea
        value={text}
        onChange={e => setText(e.target.value)}
        rows={3}
        maxLength={5000}
        placeholder={t('What went wrong, or what looks off?')}
        aria-label={t('What went wrong, or what looks off?')}
      />
      {picture && (
        <Section footer={t('It shows what was on the screen, your own numbers included.')}>
          <Row icon="camera" iconTint="var(--blue)" title={t('Send the picture')}>
            <Switch checked={withPicture} onChange={setWithPicture} aria-label={t('Send the picture')} />
          </Row>
          {withPicture && (
            <img className="problem-shot" src={`data:${typeOf(picture)};base64,${picture}`} alt={t('The picture')} />
          )}
        </Section>
      )}
      <Section
        footer={
          !status
            ? t(
                'Goes to your own server. If it files reports on GitHub, anyone can read them there, picture and note included.'
              )
            : status.repo
              ? t(
                  'Your server makes it an issue in {0} on GitHub. Anyone can read it there, picture and note included.',
                  status.repo
                )
              : t('Goes to your own server and stays there.')
        }
      >
        <Row
          icon="camera"
          iconTint="var(--blue)"
          title={picture ? t('Pick another picture') : t('Add a picture')}
          accessory="chevron"
          onClick={() => fileRef.current?.click()}
        />
        <Row
          icon="info"
          iconTint="var(--grey)"
          title={showAll ? t('Hide what else is sent') : t('What else is sent')}
          subtitle={t('The last screens and taps, errors, versions and this device.')}
          accessory="chevron"
          onClick={() => setShowAll(v => !v)}
        />
        {showAll && (
          <pre className="problem-details" translate="no">
            {details}
          </pre>
        )}
      </Section>
      <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={e => void pick(e)} />
      <Button variant="primary" disabled={busy} onClick={() => void submit()}>
        {busy ? t('Sending…') : t('Send report')}
      </Button>
    </>
  )
}

let opening = false
function open(moment: Moment): void {
  useUI.getState().openSheet(close => <ProblemSheet moment={moment} close={close} />)
}
export async function openProblemSheet(screenshot: boolean): Promise<void> {
  if (opening) return
  opening = true
  try {
    open(await captureMoment(screenshot))
  } finally {
    opening = false
  }
}

let started = false
/** start.tsx, a moment after the start. */
export function startProblemReports(): void {
  if (started) return
  started = true
  const signedIn = () => !!useStore.getState().user
  startReports(signedIn)
  void onScreenshot(() => {
    note('screenshot taken')
    if (!signedIn()) return
    // Taken now: by the time the offer is tapped the screen may be another.
    void captureMoment(true).then(moment =>
      useUI.getState().toast(t('Something wrong here?'), {
        action: t('Report'),
        icon: 'flag',
        top: true,
        ms: 10_000,
        onAction: () => open(moment)
      })
    )
  })
}
