// The measuring tape with a button on a spot of the round (views/MeasureRound.tsx, #552): what it shows now, large, since the
// phone lies on a table, and what to do when nothing comes. Typing goes on beside it all the time.
import { useEffect, useState, type ReactNode } from 'react'
import { fmtNum } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import { toMeasurementDisplay } from '@forklift/core/measurements'
import { hasMoved } from '@forklift/core/tape'
import { openAppSettings } from '../lib/app-settings.ts'
import { copyText } from '../lib/clipboard.ts'
import { allowScale, enableBluetooth, refreshScale, useScale } from '../store/useScale.ts'
import { startTape, stopTape, takeRefused, tapeDetails, useTape, type Refused } from '../store/useTape.ts'
import { useUI } from '../store/useUI.ts'
import { Button } from './ui.tsx'

/** Whether this phone can do it. Asks the person nothing. */
function useSupported(): boolean {
  const supported = useScale(s => s.supported)
  useEffect(() => {
    if (supported == null) void refreshScale()
  }, [supported])
  return supported === true
}

/** Below the field, out of the way of who types: the way to the tape where there is one, and back. */
export function TapeButtons() {
  const supported = useSupported()
  const on = useTape(s => s.on)
  const ended = useTape(s => s.ended)
  if (!supported) return null
  return (
    <div className="mround-tape-acts">
      {on ? (
        <Button size="sm" variant="ghost" icon="xmark" onClick={stopTape}>
          {t('Without the tape')}
        </Button>
      ) : (
        !ended && (
          <Button size="sm" variant="ghost" icon="ruler" onClick={() => void startTape()}>
            {t('Use a Bluetooth tape')}
          </Button>
        )
      )}
      <TapeDetails />
    </div>
  )
}

export function TapeDetails() {
  const used = useTape(s => s.used)
  const toast = useUI(s => s.toast)
  const [busy, setBusy] = useState(false)
  if (!used) return null
  const copy = async () => {
    setBusy(true)
    const text = await tapeDetails().catch(() => null)
    if (!text) toast(t('Nothing to copy yet.'))
    else toast((await copyText(text)) ? t('Copied') : t('Could not copy'))
    setBusy(false)
  }
  return (
    <Button size="sm" variant="ghost" icon="copy" disabled={busy} onClick={() => void copy()}>
      {t('Copy the tape’s details')}
    </Button>
  )
}

const REFUSED: Record<Refused, (length: string) => string> = {
  zero: () =>
    t(
      'The tape was set to zero, so nothing was taken. If it was not all the way in, its numbers are too small now: let it in and hold its button again.'
    ),
  straight: () => t('Nothing was taken: the tape measures straight, not around you.'),
  range: length => t('{0} looks off, so it was not taken.', length),
  first: length => t('The tape was only just heard. Press its button again to take {0}.', length),
  still: () => t('Not taken: the tape is still where the last value came from. Take it off first.'),
  measured: () => t('Not taken: this spot has its value. Tap “Measure again” first.'),
  typed: () => t('Not taken: there is a number in the field. Save it or clear it first.'),
  covered: length => t('{0} was not taken, because something else was open.', length)
}

/** What it says while there is no length to show. */
function Waiting(): ReactNode {
  const { where, trouble, seen } = useTape()
  const permission = useScale(s => s.permission)
  if (where === 'blocked')
    return (
      <>
        <p>{t('ForkLift may not look for nearby devices. You can go on typing.')}</p>
        {permission === 'blocked' ? (
          <Button size="sm" variant="tinted" onClick={() => void openAppSettings()}>
            {t('Open settings')}
          </Button>
        ) : (
          <Button size="sm" variant="tinted" onClick={() => void allowScale()}>
            {t('Allow')}
          </Button>
        )}
      </>
    )
  if (where === 'bluetooth')
    return (
      <>
        <p>{t('Bluetooth is off. You can go on typing.')}</p>
        <Button size="sm" variant="tinted" onClick={() => void enableBluetooth()}>
          {t('Turn on')}
        </Button>
      </>
    )
  if (trouble === 'other')
    return <p>{t('Something here is named like the tape, but is not one ForkLift knows. Still looking.')}</p>
  if (trouble === 'unknown') return <p>{t('The tape sends something ForkLift can’t read. Please type instead.')}</p>
  if (where === 'connecting' || where === 'connected') return <p>{t('Connecting to the tape')}</p>
  return (
    <p>
      {seen
        ? t('The tape is asleep. Switch it on and it connects by itself. What was taken is saved.')
        : t('Looking for the tape. Switch it on and keep it near the phone.')}
    </p>
  )
}

/** The tape at the top of a spot, while it is on. `unit`: the app's own, whatever the tape's display is set to. */
export function SpotTape({ unit }: { unit: 'cm' | 'in' }) {
  const { on, ended, live, taken, refused } = useTape()
  if (!on)
    return ended ? (
      <div className="mround-tape">
        <p>{t('Not looking for the tape any more. You can type, or look for it again.')}</p>
        <Button size="sm" variant="tinted" onClick={() => void startTape()}>
          {t('Look again')}
        </Button>
      </div>
    ) : null
  const length = (cm: number) => `${fmtNum(toMeasurementDisplay(cm, unit, null))} ${unit}`
  const straight = live && !live.around
  return (
    <div className="mround-tape">
      {!live && <Waiting />}
      {live?.around && (
        <p className="mround-value">
          {/* Always with its decimal, or the number would jump about while it moves. */}
          {toMeasurementDisplay(live.cm, unit, null)?.toFixed(1)} <i>{unit}</i>
        </p>
      )}
      {straight && <p>{t('The tape measures straight, not around you. Hold its M button until it switches over.')}</p>}
      {/* The moving number is not read out, only what became of a press. */}
      <output>
        {refused && !(straight && refused.why === 'straight') ? REFUSED[refused.why](length(refused.cm)) : ''}
      </output>
      {live?.around && !refused && live.cm > 0 && hasMoved(taken, live.cm) && (
        <p className="mround-last">{t('Press the tape’s button to take it.')}</p>
      )}
      {refused && ['first', 'still', 'covered'].includes(refused.why) && (
        <Button size="sm" variant="tinted" onClick={takeRefused}>
          {t('Take {0}', length(refused.cm))}
        </Button>
      )}
    </div>
  )
}
