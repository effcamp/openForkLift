// What the workout screen shows while no workout is open: pick one to start.
import { DAYN, exCount, todayISO } from '@forklift/core/format'
import { effectiveRoutineIds, effectiveRoutines } from '@forklift/core/history'
import { t } from '@forklift/core/i18n'
import type { Routine } from '@forklift/core/model'
import { pinState } from '@forklift/core/queue'
import { Fragment, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Icon from '../../../components/Icon.tsx'
import { startEasy, startOrPreview, startShort } from '../../../components/StartSheets.tsx'
import { Button } from '../../../components/ui.tsx'
import { glyphOf } from '../../../lib/glyphs.ts'
import { folderOpen, groupRoutines, setFolderOpen } from '../../../lib/routine-folders.ts'
import { startFlow } from '../../../sheets.tsx'
import { useRoutines } from '../../../store/gym-records.ts'
import { useLiveStore as useStore } from '../types.ts'
import { weekdayOf } from '@forklift/core/time'

// The routines not on today, under their folders the way Plan shows them (#1347): two "Leg Day"s
// in different blocks are told apart, and a folder folds away here as it does on Plan (the same
// remembered state, lib/routine-folders.ts, so the Archive starts folded on both).
function OtherRoutines({ routines }: { routines: Routine[] }) {
  const [openFolders, setOpenFolders] = useState<Record<string, boolean | undefined>>({})
  const toggle = (f: string, open: boolean) => {
    setFolderOpen(f, open)
    setOpenFolders(o => ({ ...o, [f.toLowerCase()]: open }))
  }
  const rows = (list: Routine[]) => (
    <div className="list">
      {list.map(r => (
        <div key={r.id} className="item" onClick={() => startOrPreview([r.id])}>
          <span className="lrow-i">
            <Icon name={glyphOf(r.emoji)} />
          </span>
          <div className="grow">
            <div className="tt">{r.name}</div>
            <div className="ss">{exCount(r.ex.length)}</div>
          </div>
          <span className="tag acc">{t('Start')}</span>
        </div>
      ))}
    </div>
  )
  return (
    <>
      <h4 className="sec">{t('Other routines')}</h4>
      {groupRoutines(routines).map(g => {
        if (!g.routines.length) return null
        if (!g.folder) return <Fragment key="loose">{rows(g.routines)}</Fragment>
        const open = openFolders[g.folder.toLowerCase()] ?? folderOpen(g.folder)
        return (
          <div key={'f' + g.folder} className="plan-folder-sect" data-folder={g.folder}>
            <button type="button" className="plan-folder" aria-expanded={open} onClick={() => toggle(g.folder, !open)}>
              <Icon name="folder" />
              <span className="grow">{g.folder}</span>
              <span className="n">{g.routines.length}</span>
              <Icon name="chevronRight" className="chev" />
            </button>
            {open && rows(g.routines)}
          </div>
        )
      })}
    </>
  )
}

export function StartChooser() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const todayIds = effectiveRoutineIds(S, todayISO())
  const todayRoutines = effectiveRoutines(S, todayISO())
  const todayName = todayRoutines.map(r => r.name).join(' + ')
  const todayOvr =
    S.dayPlan?.[todayISO()] !== undefined && pinState(S, S.dayPlan?.[todayISO()], todayISO(), todayISO()) !== 'done' // a fulfilled pin is no override
  const idSet = new Set(todayIds)
  const routines = useRoutines()
  const others = routines.filter(r => !idSet.has(r.id))
  return (
    <div className="narrow">
      <div className="hdr">
        <div>
          <h1>{t('Start workout')}</h1>
          <div className="sub">
            {t(DAYN[weekdayOf(todayISO())])} ·{' '}
            {todayRoutines.length ? t('today is {0}', todayName) : t('rest day, but no one’s stopping you')}
          </div>
        </div>
      </div>
      {todayRoutines.length > 0 && (
        <div className="card" style={{ borderColor: 'var(--acc)' }}>
          <h2 className="accent">
            {t("Today's plan")}
            {todayOvr ? ' · ' + t('rescheduled') : ''}
          </h2>
          <div className="row between" style={{ marginBottom: 12 }}>
            <div>
              <div className="big">{todayName}</div>
              <div className="muted small">{exCount(todayRoutines.reduce((n, r) => n + r.ex.length, 0))}</div>
            </div>
            <span className="lrow-i" style={{ width: 38, height: 38, borderRadius: 9, fontSize: 'var(--fs-title2)' }}>
              <Icon name={glyphOf(todayRoutines[0]?.emoji)} />
            </span>
          </div>
          <Button variant="primary" icon="play" onClick={() => startOrPreview(todayIds)}>
            {t('Start {0}', todayName)}
          </Button>
          <div style={{ height: 8 }} />
          <Button variant="ghost" className="dim" icon="stopwatch" onClick={() => startShort(todayIds)}>
            {t('Short on time')}
          </Button>
          <Button variant="ghost" className="dim" icon="gauge" onClick={() => startEasy(todayIds)}>
            {t('Easy session')}
          </Button>
        </div>
      )}
      {others.length > 0 && <OtherRoutines routines={others} />}
      <div style={{ height: 14 }} />
      <Button icon="shuffle" onClick={() => startFlow([])}>
        {t('Freestyle workout (pick as you go)')}
      </Button>
      {!routines.length && (
        <>
          <div style={{ height: 10 }} />
          <Button variant="primary" onClick={() => nav('/plan')}>
            {t('Build a plan first')}
          </Button>
        </>
      )}
    </div>
  )
}
