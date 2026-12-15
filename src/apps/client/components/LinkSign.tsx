// The device button in the workout's top bar (docs/dev/DEVICE_LINK_STATUS.md): one round button
// beside ⋯ with a picture of the sync server's cloud, else a dim phone. Trouble turns the ring
// orange and changes the glyph's shape. Every change is a CSS transition on data-state, so nothing replays on a re-render.
// Opens the Devices sheet.
import { useLayoutEffect, useRef, useState } from 'react'
import { t } from '@forklift/core/i18n'
import { signFace } from '../lib/device-link-status.ts'
import { useDeviceLink } from './useDeviceLink.ts'

// Nothing live to sync in the editor of a saved workout or a backfill, or in the tour's sandbox.
export const showLinkSign = (A: { backfill?: unknown }, editing: unknown, tour: unknown): boolean =>
  !(A.backfill || editing) && !tour

const NAME = { server: () => t('Sync server') }
const WORD = { ok: () => t('All synced'), wait: () => t('Waiting to sync'), offline: () => t('Offline') }

/** What the top bar's sign shows (lib/device-link-status.ts signFace). */
export interface SignFace {
  device: 'cloud' | 'phone'
  state: string
  kind: string | null
  row: { kind: 'server'; state: 'ok' | 'wait' | 'offline' } | null
}

export function signLabel(f: SignFace): string {
  if (f.state === 'none') return t('Devices') + ': ' + t('Nothing connected')
  if (!f.row) return t('Devices')
  return t('Devices') + ': ' + NAME[f.row.kind]() + ', ' + WORD[f.row.state]()
}

// 24 px drawings in the bar's 1.6 px stroke.
const CLOUD = 'M7 18.2h10.2a3.6 3.6 0 0 0 .1-7.2 5.4 5.4 0 0 0-10.4.6A3.3 3.3 0 0 0 7 18.2Z'
function Cloud() {
  return (
    <>
      <path className="ds-fill" d={CLOUD} />
      <path className="ds-body" d={CLOUD} />
      <path className="ds-alert ds-slash" d="M4.6 4.4l14.8 15.4" />
    </>
  )
}
function Phone() {
  return (
    <>
      <rect className="ds-body" x="7.6" y="3.4" width="8.8" height="17.2" rx="2.4" />
      <path className="ds-body" d="M10.6 6h2.8" />
    </>
  )
}
const GLYPH = { cloud: Cloud, phone: Phone }

export default function LinkSign() {
  return <DeviceSign face={signFace(useDeviceLink()) as SignFace} />
}

// The screen wakes only on a real change into Live (from checking, trouble or nothing), never when
// the button mounts already live, and a re-render mid-wake does not cut it short.
const WAKES_FROM = ['checking', 'trouble', 'none']
const WAKES = ['ds-wake']
export function DeviceSign({ face: f }: { face: SignFace }) {
  const was = useRef(f.state)
  const [waking, setWaking] = useState(false)
  useLayoutEffect(() => {
    if (f.state !== was.current) setWaking(f.state === 'live' && WAKES_FROM.includes(was.current))
    was.current = f.state
  }, [f.state])
  const label = signLabel(f)
  const Glyph = GLYPH[f.device]
  const open = () => {
    void import('./DevicesSheet.tsx').then(m => m.openDevicesSheet())
  }
  return (
    <button
      type="button"
      className="iconbtn dev-sign"
      data-device={f.device}
      data-state={f.state}
      data-wake={waking || undefined}
      onAnimationEnd={e => WAKES.includes(e.animationName) && setWaking(false)}
      aria-label={label}
      title={label}
      onClick={open}
    >
      <svg className="ds-ring" viewBox="0 0 36 36" aria-hidden="true">
        <circle cx="18" cy="18" r="17.1" />
      </svg>
      <svg className="ds-glyph" viewBox="0 0 24 24" aria-hidden="true">
        <defs>
          <filter id="ds-blur" x="-60%" y="-60%" width="220%" height="220%">
            <feGaussianBlur stdDeviation="2" />
          </filter>
        </defs>
        <Glyph key={f.device} />
      </svg>
    </button>
  )
}
