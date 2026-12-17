import { useStore } from '../store/useStore.ts'
import { exCount } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import Icon from '../components/Icon.tsx'
import { glyphOf } from '../lib/glyphs.ts'
import { tappable } from '../lib/use-sheet-keyboard.ts'
import { buildSessionEntries } from '@forklift/core/session-start'
import { joinSessionNoProg } from '../lib/session-noprog.ts'
import { deriveSessionName } from '../lib/session-merge.ts'
import { sessionHistory } from '@forklift/core/backfill'
import type { Routine } from '@forklift/core/model'
import { update, toast, S, ui } from './shared.ts'

/* ============================ add a routine mid-session ============================ */
// The workout header ⋮ → Add routine. Single-pick: a routine already in the session, or one
// with no exercises, is shown disabled and tagged. Picking one appends its entries (each
// stamped with its `rid`), extends `s.active.routineIds`, and re-derives the session name.
// `s.active.cur` is left where it is — the appended block is reached by scrolling / Next.
function AddRoutineToSession({ close }: { close: () => void }) {
  const st = useStore(s => s.S)
  const active = st.active
  if (!active) return null
  const inSession = new Set(([] as string[]).concat(active.routineIds || []))
  const add = (r: Routine) => {
    const entries = buildSessionEntries(sessionHistory(st), r).map(e => ({ ...e, rid: r.id }))
    update(s => {
      if (!s.active) return
      // A session kept out of progression as a whole (the header ⋮) keeps the routine's
      // exercises out too, the same as an exercise added on its own.
      const a = s.active
      a.entries.push(...entries.map(e => joinSessionNoProg(a, e)))
      a.routineIds = [...([] as string[]).concat(a.routineIds || []), r.id]
      if (!a.customName) {
        a.name = deriveSessionName(
          a.routineIds.map(id => s.routines.find(x => x.id === id)?.name).filter((n): n is string => !!n)
        )!
      }
    })
    close()
    toast(t('{0} added ({1})', r.name, exCount(r.ex.length)))
  }
  return (
    <>
      <h3>{t('Add routine')}</h3>
      <div className="list">
        {st.routines.map(r => {
          const already = inSession.has(r.id)
          const empty = !(r.ex || []).length
          const disabled = already || empty
          return (
            <div
              key={r.id}
              className={'item' + (disabled ? ' disabled' : '')}
              aria-disabled={disabled || undefined}
              {...tappable(disabled ? null : () => add(r))}
            >
              <span className="lrow-i">
                <Icon name={glyphOf(r.emoji)} />
              </span>
              <div className="grow">
                <div className="tt">{r.name}</div>
                <div className="ss">{exCount(r.ex.length)}</div>
              </div>
              {already ? (
                <span className="tag">{t('already added')}</span>
              ) : empty ? (
                <span className="tag">{t('no exercises')}</span>
              ) : (
                <Icon name="chevronRight" className="chev" />
              )}
            </div>
          )
        })}
      </div>
    </>
  )
}
export function addRoutineToSessionSheet() {
  if (!S().active) return
  ui().openSheet(close => <AddRoutineToSession close={close} />)
}
