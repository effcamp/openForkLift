// "Export as spreadsheet (CSV)" (#647): pick a stretch of days, then the workouts (one row per
// set) or body weight and measurements (one row per day) as a CSV file (lib/export-csv.ts). The
// phone hands the file to the share sheet, the browser downloads it, the same way the JSON backup goes.
import { useState } from 'react'
import { useStore } from '../store/useStore.ts'
import { useUI } from '../store/useUI.ts'
import { t, tn } from '@forklift/core/i18n'
import { todayISO, fmtDate } from '@forklift/core/format'
import { reportRange } from '../lib/report.ts'
import { workoutsCSV, bodyCSV, csvCounts, type CsvRange } from '../lib/export-csv.ts'
import { MOBILE, shareExport } from '../lib/mobile.ts'
import { Button, Segmented, Row } from './ui.tsx'
import DateField from './DateField.tsx'

/** Save a text file: the share sheet on the phone (WKWebView can't download a blob), a download on the web. */
export async function saveCSV(text: string, name: string): Promise<void> {
  if (MOBILE) {
    await shareExport(text, name)
    return
  }
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60000)
}

type RangeKey = 'all' | '3m' | '4w' | 'custom'

export function CsvExportSheet({ close }: { close: () => void }) {
  const S = useStore(s => s.S)
  const toast = useUI(s => s.toast)
  const today = todayISO()
  const [range, setRange] = useState<RangeKey>('all')
  const [from, setFrom] = useState<string>(() => reportRange('4w', { today }).from)
  const [to, setTo] = useState(today)
  // "All" is no range at all, so a first workout from years ago is in without picking a date.
  const r: CsvRange = range === 'all' ? { from: null, to: null } : reportRange(range, { from, to, today })
  const counts = csvCounts(S, r)
  const save = async (kind: 'body' | 'workouts') => {
    const st = useStore.getState().S
    const text = (kind === 'body' ? bodyCSV : workoutsCSV)(st, r)
    const name = 'forklift-' + (kind === 'body' ? 'body' : 'workouts') + '-' + today + '.csv'
    close()
    try {
      await saveCSV(text, name)
      toast?.(t('CSV exported'))
    } catch {
      /* share sheet dismissed */
    }
  }
  return (
    <>
      <h3>{t('Export as spreadsheet (CSV)')}</h3>
      <div className="muted small" style={{ marginBottom: 12 }}>
        {t('One row per set, for Excel, Sheets, your coach or another app. ForkLift reads it back too.')}
      </div>
      <Segmented
        value={range}
        onChange={setRange}
        options={[
          { value: 'all', label: t('All') },
          { value: '3m', label: t('3 months') },
          { value: '4w', label: t('4 weeks') },
          { value: 'custom', label: t('Custom') }
        ]}
      />
      {range === 'custom' && (
        <div style={{ marginTop: 10 }}>
          <Row icon="calendar" title={t('From')}>
            <DateField compact value={from} max={to || today} onChange={setFrom} label={t('From')} />
          </Row>
          <Row icon="calendar" title={t('To')}>
            <DateField compact value={to} min={from} max={today} onChange={setTo} label={t('To')} />
          </Row>
        </div>
      )}
      <div className="small dim" style={{ margin: '10px 2px 14px' }} data-csv-summary>
        {range === 'all'
          ? t('All')
          : r.from === r.to
            ? fmtDate(r.from, true, true)
            : fmtDate(r.from, false, true) + ' – ' + fmtDate(r.to, false, true)}
      </div>
      {/* Each file says what it holds: sets don't go into the body file, weigh-ins don't go into the workouts one. */}
      <Button variant="primary" icon="share" onClick={() => void save('workouts')}>
        {t('Workouts (CSV)')}
      </Button>
      <div className="small dim" style={{ margin: '4px 2px 12px' }} data-csv-count="workouts">
        {tn('{0} workout', '{0} workouts', counts.workouts) + ' · ' + tn('{0} set', '{0} sets', counts.sets)}
      </div>
      <Button icon="share" onClick={() => void save('body')}>
        {t('Body weight & measurements (CSV)')}
      </Button>
      <div className="small dim" style={{ margin: '4px 2px 0' }} data-csv-count="body">
        {tn('{0} weigh-in', '{0} weigh-ins', counts.weighIns) +
          (counts.measurements ? ' · ' + tn('{0} measurement', '{0} measurements', counts.measurements) : '')}
      </div>
    </>
  )
}

export const csvExportSheet = () => useUI.getState().openSheet((close: () => void) => <CsvExportSheet close={close} />)
