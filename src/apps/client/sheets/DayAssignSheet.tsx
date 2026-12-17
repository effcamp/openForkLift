import { useStore } from '../store/useStore.ts'
import { withDayApart } from '../lib/day-sessions.ts'
import { exCount, DAYN } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import Icon from '../components/Icon.tsx'
import { Button, Segmented } from '../components/ui.tsx'
import { glyphOf } from '../lib/glyphs.ts'
import { tappable } from '../lib/use-sheet-keyboard.ts'
import { update, ui } from './shared.ts'

// Plan → Schedule → a weekday. One sheet for the whole day: tap routines to put them on it or
// take them off (two or more make a combined day, docs/design/COMBINE_ROUTINES.md), in the order
// tapped, which is the order the session runs them; "Rest day" clears it. The sheet stays open
// for a second pick, so "Done" closes it. The weekday never stores [] (the key goes instead).
function DayAssign({ day, close }: { day: number; close: () => void }) {
  const st = useStore(s => s.S)
  const cur = ([] as string[]).concat(st.week![day] || [])
  const toggle = (id: string) =>
    update(s => {
      const ids = ([] as string[]).concat(s.week![day] || [])
      const next = ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]
      if (next.length) s.week![day] = next
      else delete s.week![day]
    })
  const rest = () => {
    update(s => {
      delete s.week![day]
    })
    close()
  }
  return (
    <>
      <h3 style={{ marginBottom: 2 }}>{t(DAYN[day])}</h3>
      <div className="muted small" style={{ marginBottom: 10 }}>
        {t('Pick one routine, or more to train them together.')}
      </div>
      <div className="list menu-list">
        <div className="item menu-item" {...tappable(rest)}>
          <span className="lrow-i" style={{ background: 'var(--surface-3)' }}>
            <Icon name="moon" />
          </span>
          <div className="grow">
            <div className="tt">{t('Rest day')}</div>
          </div>
          <span className={'menu-on' + (!cur.length ? ' is-on' : '')}>
            <Icon name="check" />
          </span>
        </div>
        {st.routines.map(r => {
          const on = cur.includes(r.id)
          return (
            <div key={r.id} className="item menu-item" aria-pressed={on} {...tappable(() => toggle(r.id))}>
              <span className="lrow-i">
                <Icon name={glyphOf(r.emoji)} />
              </span>
              <div className="grow">
                <div className="tt">{r.name}</div>
                <div className="ss">{exCount(r.ex.length)}</div>
              </div>
              <span className={'menu-on' + (on ? ' is-on' : '')}>
                <Icon name="check" />
              </span>
            </div>
          )
        })}
      </div>
      {/* Two or more on one day (#908): one combined session, or each its own session with its own
        Start on Home (a run in the morning, the ankle work at night). */}
      {cur.length > 1 && (
        <div style={{ marginTop: 14 }}>
          <div className="small muted" style={{ marginBottom: 6 }}>
            {t('Train them')}
          </div>
          <Segmented
            value={st.weekApart?.[day] === true ? 'apart' : 'together'}
            onChange={v =>
              update(s => {
                s.weekApart = withDayApart(s.weekApart, day, v === 'apart')
              })
            }
            options={[
              { value: 'together', label: t('Together') },
              { value: 'apart', label: t('Separately') }
            ]}
          />
          <div className="small dim" style={{ marginTop: 6 }}>
            {st.weekApart?.[day] === true
              ? t('Each one is its own workout, with its own Start on Home.')
              : t('One workout, one after the other.')}
          </div>
        </div>
      )}
      <div style={{ height: 12 }} />
      <Button variant="primary" onClick={close}>
        {t('Done')}
      </Button>
    </>
  )
}
export const dayAssignSheet = (day: number) => ui().openSheet(close => <DayAssign day={day} close={close} />)
