// A label's photo on the form it fills in (views/OwnFood.tsx, views/SupplementEdit.tsx): take or
// choose one, the photo beside what was read off it, and how the reading went (lib/label-scan.ts).
import { useEffect, useEffectEvent, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { t } from '@forklift/core/i18n'
import { askPhoto, forgetScan, keptScan, readLabelPhoto, type Typed } from '../lib/label-scan.ts'
import type { Readings } from '../lib/ocr.worker.ts'
import { Button } from './ui.tsx'

type Scan = { photo: File; state: 'reading' | 'none' | 'failed' } | { photo: File; state: 'read'; text: string }

/**
 * The photo of a new form's label. `onRead` takes what was read into the form, and says so in a line.
 * `typed` is what the form holds, kept should Android close the app behind its camera.
 */
export function useLabelPhoto<K extends keyof Readings>(o: {
  of: K
  isNew: boolean
  /** false while the form cannot take a reading yet */
  ready?: boolean
  typed: Typed | null
  onRead: (r: Readings[K]) => string
}) {
  const here = useLocation()
  const [scan, setScan] = useState<Scan | null>(() => {
    const photo = o.isNew ? keptScan().photo : null
    return photo && { photo, state: 'reading' }
  })
  useEffect(forgetScan, [])
  const { of, ready = true } = o
  const reading = scan?.state === 'reading' ? scan.photo : null
  const take = useEffectEvent((photo: File, r: Readings[K] | null) =>
    setScan(r ? { photo, state: 'read', text: o.onRead(r) } : { photo, state: 'none' })
  )
  useEffect(() => {
    if (!reading || !ready) return undefined
    const stop = new AbortController()
    const read = async () => {
      try {
        const r = await readLabelPhoto(reading, of, stop.signal)
        if (!stop.signal.aborted) take(reading, r)
      } catch {
        if (!stop.signal.aborted) setScan({ photo: reading, state: 'failed' })
      }
    }
    void read()
    return () => stop.abort()
  }, [reading, of, ready])
  const photograph = async (from: 'camera' | 'files') => {
    const photo = await askPhoto(from, here.pathname + here.search, o.typed)
    if (photo) setScan({ photo, state: 'reading' })
  }
  return { scan, reading: !!reading, photograph }
}

/** The photographed label and what came of it. */
function Photo({ scan, none }: { scan: Scan; none: string }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    const u = URL.createObjectURL(scan.photo)
    // oxlint-disable-next-line react/set-state-in-effect -- the address lives as long as the photo is shown
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [scan.photo])
  const text = {
    reading: () => t('Reading the label…'),
    none: () => none,
    failed: () => t('The label could not be read on this device. Type it in below.'),
    read: () => (scan.state === 'read' ? scan.text : '')
  }[scan.state]
  return (
    <div className="food-scan">
      {url && <img src={url} alt={t('The photographed label')} />}
      <output className="muted small food-note">{text()}</output>
    </div>
  )
}

/** The photo, or `hint` before there is one, and the buttons for one. `none` is said when nothing was found in it. */
export function LabelPhoto({
  label,
  hint,
  none
}: {
  label: ReturnType<typeof useLabelPhoto>
  hint: string
  none: string
}) {
  const { scan, reading, photograph } = label
  return (
    <>
      {scan ? <Photo scan={scan} none={none} /> : <p className="muted small food-note">{hint}</p>}
      <div className="food-scan-acts">
        <Button
          variant={scan ? 'tinted' : 'primary'}
          icon="camera"
          disabled={reading}
          onClick={() => void photograph('camera')}
        >
          {scan ? t('Photograph again') : t('Scan the label')}
        </Button>
        <Button variant="tinted" icon="image" disabled={reading} onClick={() => void photograph('files')}>
          {t('Choose from gallery')}
        </Button>
      </div>
    </>
  )
}
