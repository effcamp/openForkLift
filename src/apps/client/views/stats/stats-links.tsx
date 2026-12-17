import { fmtDate } from '@forklift/core/format'
import { t } from '@forklift/core/i18n'
import { linkShown } from '../../lib/page-layout.ts'
import { Row } from '../../components/ui.tsx'
import { isOn } from '@forklift/core/modules'
import type { State } from '@forklift/core/model'
import type { NavigateFunction } from 'react-router-dom'

// The pages behind Stats as one grouped list (stats redesign): they were four cards with a
// paragraph and an Open button each, dressed as content. Under Body, where two of them live;
// with the Body module off, at the end of Lifts, without the two that are Body's.
// Each row can be switched off in Customize, and the whole list hidden there (lib/page-layout.ts).
// A function, not a component: the page leaves the whole block out when no row is left.
export function statsLinks(S: State, nav: NavigateFunction, measured: string | undefined) {
  const keep = (id: string) => linkShown(S, id)
  const bodyOn = isOn(S, 'body')
  const linkRows = [
    keep('measurements') && bodyOn && (
      <Row
        key="m"
        title={t('Body measurements')}
        accessory="chevron"
        tour="stats-measure"
        className="stats-link"
        value={measured ? fmtDate(measured, true) : null}
        onClick={() => void nav('/measurements')}
      />
    ),
    keep('balance') && S.workouts.length > 0 && (
      <Row
        key="b"
        title={t('Structural balance')}
        subtitle={t('See which lift is holding back the rest.')}
        accessory="chevron"
        className="stats-link"
        onClick={() => void nav('/structural-balance')}
      />
    ),
    // Every note in one feed (views/Journal.tsx): workouts, sets, exercises, check-ins, days off.
    keep('journal') && (
      <Row
        key="j"
        title={t('Journal')}
        subtitle={t('Every note you wrote, in one place.')}
        accessory="chevron"
        className="stats-link"
        onClick={() => void nav('/journal')}
      />
    ),
    keep('tools') && (
      <Row
        key="t"
        title={t('Tools')}
        subtitle={t('1RM table, RPE load, DOTS, BMI, body fat, pace.')}
        accessory="chevron"
        className="stats-link"
        onClick={() => void nav('/tools')}
      />
    )
  ].filter(Boolean)
  return (
    linkRows.length > 0 && (
      <div>
        <h4 className="sec">{t('More')}</h4>
        <div className="sect-b stats-links" data-stats-links>
          {linkRows}
        </div>
      </div>
    )
  )
}
