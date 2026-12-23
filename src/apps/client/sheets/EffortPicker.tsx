import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { fmtNum } from '@forklift/core/format'
import { EFFORT, type EffortKind, capEffort, stepEffort } from '@forklift/core/history'
import { toScale, rirOf, LIFT_PRESETS, CARDIO_PRESETS, EXACT_START_RIR, effortColor } from '../lib/effort.ts'
import { t } from '@forklift/core/i18n'
import { nameIn } from '../lib/a11y-name.ts'
import Icon from '../components/Icon.tsx'
import { Button, NumberField } from '../components/ui.tsx'
import { tappable } from '../lib/use-sheet-keyboard.ts'
import { ui } from './shared.ts'

/* ============================ effort quick picker (RIR / RPE) ============================ */
// Rating a set used to mean walking a +/- stepper up the scale — eleven taps to log "5 reps
// left". This is the one-tap replacement: a colour-coded button per preset, plus a free field
// for the value between two presets. Presets are stored in RIR internally; a profile that logs
// RPE sees the same buttons labelled on its own scale (toScale), coloured identically — the
// colour is the effort, not the number, so 0 RIR and 10 RPE are both the "went to failure" end.
type OnEffort = (v: number | null) => void
function EffortPicker({
  kind,
  value,
  onPick,
  close,
  cardio = false
}: {
  kind: EffortKind
  value: number | null | undefined
  onPick: OnEffort
  close: () => void
  cardio?: boolean
}) {
  // Local mirror so the ticked preset and the exact field track typing live.
  const [v, setV] = useState(value ?? null)
  // The exact field used to write through on every change, and onPick concludes the set (issue
  // #64): it ticks the set, beeps and starts the rest. Since + on an unrated set gives a value at
  // once, one tap of it — or typing the `1` of `10` — was a committed rating, fired
  // under the sheet you were still typing into, and on the last set of the last exercise it
  // stacked workoutCompleteSheet on top of the picker. So typing moves the mirror only, and the
  // rating is written once, when the sheet goes away: Done, the backdrop, a swipe or Escape all
  // unmount this. A preset row still commits on the spot, which is what makes it one tap.
  const typed = useRef(value ?? null)
  const done = useRef(false)
  const set = (nv: number | null) => {
    typed.current = nv
    setV(nv)
  }
  useEffect(
    () => () => {
      if (done.current) return
      if (typed.current !== (value ?? null)) onPick(typed.current)
    },
    []
  )
  // `v` is in the profile's own scale (whatever sits on the set: s.rir or s.rpe). Compare in
  // RIR so the tick lands on the right preset on either scale, and so a typed RPE colours the
  // same as the RIR it equals.
  const curRir = rirOf(kind === 'rpe' ? { rpe: v } : { rir: v })
  const curColor = effortColor(curRir)
  const commit = (nv: number | null) => {
    done.current = true
    close()
    onPick(nv)
  }
  const pick = (rir: number) => commit(toScale(kind, rir))
  // The list has everything down to 3 reps left, so + on an unrated set goes on from there: RPE 6 is
  // where that scale starts anyway, but RIR starts at 0, eight taps from 4 (#567).
  const step = (dir: number) => set(v == null && dir > 0 ? toScale(kind, EXACT_START_RIR) : stepEffort(kind, v, dir))
  const hd = EFFORT[kind].hd
  // Same list the ⋯ menus use: a tinted square with the value where the icon goes, the sentence
  // as the row title, a tick on the current one. The exact field is the app's own stepper,
  // tinted like the logged cell in the set row, so the sheet and the row read as one thing.
  return (
    <>
      <h3 style={{ marginBottom: 2 }}>{cardio ? t('How hard did that feel?') : t('How hard was that set?')}</h3>
      <div className="muted small" style={{ marginBottom: 10 }}>
        {cardio
          ? t('Tap how it felt, or type an exact {0}.', hd)
          : t('Tap how many reps you had left, or type an exact {0}.', hd)}
      </div>
      <div className="list menu-list effpick">
        {(cardio ? CARDIO_PRESETS : LIFT_PRESETS).map(p => {
          const label = fmtNum(toScale(kind, p.rir)) + (p.tail ? '+' : '')
          const on = curRir != null && curRir === p.rir
          return (
            <div
              key={p.rir}
              className={'item menu-item' + (on ? ' on' : '')}
              style={{ '--bc': effortColor(p.rir) } as CSSProperties}
              {...tappable(() => pick(p.rir))}
            >
              <span className="lrow-i effpick-n">{label}</span>
              <div className="grow">
                <div className="tt">{t(p.feel)}</div>
              </div>
              <span className={'menu-on' + (on ? ' is-on' : '')}>
                <Icon name="check" />
              </span>
            </div>
          )
        })}
        <div className="item menu-item effpick-free">
          <div className="grow">
            <div className="tt">{t('Exact {0}', hd)}</div>
          </div>
          <div
            className="stp effcell-stp"
            style={
              curColor
                ? { color: curColor, background: `color-mix(in srgb, ${curColor} 20%, var(--surface-2))` }
                : undefined
            }
          >
            <button aria-label={nameIn(hd, t('Decrease'))} onClick={() => step(-1)}>
              <Icon name="minus" />
            </button>
            <span className="val">
              <NumberField
                decimal
                nullable
                value={v ?? ''}
                placeholder={t('Not set')}
                onChange={nv => set(capEffort(kind, nv))}
              />
            </span>
            <button aria-label={nameIn(hd, t('Increase'))} onClick={() => step(1)}>
              <Icon name="plus" />
            </button>
          </div>
        </div>
      </div>
      {v != null && (
        <>
          <div style={{ height: 10 }} />
          {/* Only after the exact field has moved the value off what is stored: the preset rows
          close themselves, so this row exists for the one path that does not. */}
          {v !== (value ?? null) && (
            <Button icon="check" onClick={() => commit(v)}>
              {t('Done')}
            </Button>
          )}
          <Button variant="ghost" className="dim" icon="xmark" onClick={() => commit(null)}>
            {t('Clear rating')}
          </Button>
        </>
      )}
      <div style={{ height: 4 }} />
    </>
  )
}
// kind is 'rir' | 'rpe'; value is the set's current rating on that scale (or null); onPick
// receives the new value on that same scale (null to clear). The caller stores it exactly as
// weight/reps are stored — a null drops the key rather than writing a zero. `cardio` shows the
// presets for a run or a ride (the caller passes 'rpe' then: reps in reserve mean nothing there).
export const effortPickerSheet = (
  kind: EffortKind,
  value: number | null | undefined,
  onPick: OnEffort,
  { cardio = false } = {}
) => ui().openSheet(close => <EffortPicker kind={kind} value={value} onPick={onPick} close={close} cardio={cardio} />)
