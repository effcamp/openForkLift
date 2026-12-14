// Vitamins and minerals (nutrition's nutrients page; root docs/WAVE3.md step 3, area 7): your daily
// average over the last week or month, food and supplements, against the reference for your sex
// and age. Where most of your food does not say, it says "not enough data", not "low". Tap one for
// its reference, upper limit and main sources, to set your own reference, or to find more of it.
// The report is worked out by nutrition's handlers (lib/food-numbers-api.ts); sex and age are the
// gym's own when its profile has them.
import { Fragment, useEffect, useState, type CSSProperties } from 'react'
import { useNavigate } from 'react-router-dom'
import { useUI } from '../store/useUI.js'
import { useFood } from '../store/useFood.ts'
import { t } from '../lib/i18n.js'
import { fmtNum } from '../lib/format.js'
import { amountText, nutrientLabel } from '../lib/food-labels.ts'
import {
  avgKnown,
  barMax,
  canFindSources,
  groupReport,
  reportRange,
  roundAmount,
  withOwnReference
} from '../lib/food-numbers.ts'
import { nutrientReport } from '../lib/food-numbers-api.ts'
import Icon from '../components/Icon.tsx'
import { Button, NumberField, Row, Section, Segmented } from '../components/ui.tsx'
import type { NutrientReport, NutrientReportItem, NutrientStatus } from '../types/food.ts'
import { foodToday } from '../lib/food-prefs.ts'
import './food.css'
import './food-numbers.css'

const toast = (msg: string) => useUI.getState().toast(msg)

const STATUS_TITLE: Record<NutrientStatus, () => string> = {
  low: () => t('Running low'),
  close: () => t('Nearly there'),
  good: () => t('Covered'),
  high: () => t('Over the limit'),
  unknown: () => t('Not enough data')
}

/** Your own number for one nutrient (from a doctor or a dietitian), or back to the reference. */
function OwnReference({ item, onSaved }: { item: NutrientReportItem; onSaved: () => void }) {
  const food = useFood()
  const [v, setV] = useState<number | null>(item.own ? item.reference : null)
  const [busy, setBusy] = useState(false)
  const title = item.limit ? t('My own limit') : t('My own target')
  async function save(value: number | null) {
    setBusy(true)
    try {
      const user = food.user ?? (await food.loadUser())
      await food.patchSettings({ nutrientRefs: withOwnReference(user.settings.nutrientRefs, item.code, value) })
      toast(t('Saved'))
      onSaved()
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="lrow fnum-own">
      <span className="lrow-m">
        <span className="lrow-t">{title}</span>
        <span className="lrow-s">
          {t('From your doctor or dietitian. The reference is {0}.', amountText(item.standard, item.unit))}
        </span>
      </span>
      <span className="fnum-own-f">
        <NumberField
          className="fnum-own-in"
          value={v}
          nullable
          onChange={setV}
          placeholder={fmtNum(roundAmount(item.standard))}
          aria-label={`${title} (${item.unit})`}
        />
        <span className="muted small">{item.unit}</span>
        {item.own && v === item.reference ? (
          <Button size="sm" disabled={busy} onClick={() => void save(null)}>
            {t('Use reference')}
          </Button>
        ) : (
          <Button size="sm" variant="tinted" disabled={busy || !v || v === item.reference} onClick={() => void save(v)}>
            {t('Save')}
          </Button>
        )}
      </span>
    </div>
  )
}

function ItemRow({
  item,
  open,
  onToggle,
  onSaved
}: {
  item: NutrientReportItem
  open: boolean
  onToggle: () => void
  onSaved: () => void
}) {
  const nav = useNavigate()
  const name = nutrientLabel(item.code)
  const known = item.status !== 'unknown'
  const max = barMax(item)
  return (
    <>
      <button type="button" className={'lrow tap fnum-row fnum-' + item.status} aria-expanded={open} onClick={onToggle}>
        <span className="lrow-m">
          <span className="lrow-t">{name}</span>
          {known ? (
            <span
              className="pbar fnum-bar"
              role="progressbar"
              aria-label={name}
              aria-valuemin={0}
              aria-valuemax={Math.round(max)}
              aria-valuenow={Math.round(Math.min(item.avg, max))}
            >
              <i style={{ '--p': max > 0 ? Math.min(1, item.avg / max) : 0 } as CSSProperties} />
            </span>
          ) : (
            <span className="lrow-s">{t('Stated for {0} % of your food', Math.round(item.coverage * 100))}</span>
          )}
          {open && (
            <span className="lrow-s fnum-more">
              {item.limit
                ? t('Keep it under {0} a day', amountText(item.reference, item.unit))
                : t('Reference {0} a day', amountText(item.reference, item.unit))}
              {item.own && ` (${t('your own')})`}
              {item.ul !== null && ` · ${t('upper limit {0}', amountText(item.ul, item.unit))}`}
              {item.avgSupp > 0 && ` · ${t('{0} from supplements', amountText(item.avgSupp, item.unit))}`}
              {item.sources.length > 0 && (
                <>
                  <br />
                  {t('Mostly from {0}', item.sources.map(s => `${s.name} ${Math.round(s.share * 100)} %`).join(', '))}
                </>
              )}
            </span>
          )}
        </span>
        <span className="lrow-v fnum-v">
          {avgKnown(item) ? amountText(item.avg, item.unit) : '–'}
          {known && <span className="muted small">{item.pct} %</span>}
        </span>
      </button>
      {open && <OwnReference key={`${item.code}-${item.reference}`} item={item} onSaved={onSaved} />}
      {open && canFindSources(item) && (
        <Row
          title={t('Where to get more {0}', name)}
          accessory="chevron"
          className="fnum-find"
          onClick={() => nav(`/food/nutrients/${encodeURIComponent(item.code)}`)}
        />
      )}
    </>
  )
}

export default function FoodNutrients() {
  const nav = useNavigate()
  const [range, setRange] = useState<7 | 30>(7)
  const [r, setR] = useState<NutrientReport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let live = true
    const { from, to } = reportRange(foodToday(), range)
    nutrientReport(from, to).then(
      x => {
        if (live) {
          setR(x)
          setError(null)
        }
      },
      e => {
        if (live) setError((e as Error).message)
      }
    )
    return () => {
      live = false
    }
  }, [range, version])
  const reload = () => setVersion(v => v + 1)
  const shown = r && reportRange(foodToday(), range).from === r.from ? r : null

  return (
    <div className="narrow food">
      <div className="hdr">
        <button type="button" className="iconbtn" data-back="/food" onClick={() => nav('/food')} aria-label={t('Food')}>
          <Icon name="chevronLeft" />
        </button>
        <div style={{ flex: 1, marginInlineStart: 12 }}>
          <h1>{t('Vitamins and minerals')}</h1>
        </div>
      </div>
      <Segmented
        className="fnum-seg"
        value={range}
        onChange={v => {
          setRange(v)
          setOpen(null)
        }}
        options={[
          { value: 7 as const, label: t('Last 7 days') },
          { value: 30 as const, label: t('Last 30 days') }
        ]}
      />
      {error && (
        <div className="card food-error">
          <div>{error}</div>
          <div style={{ height: 10 }} />
          <Button size="sm" icon="reset" onClick={reload}>
            {t('Try again')}
          </Button>
        </div>
      )}
      {!shown && !error && <div className="muted food-loading">{t('Loading…')}</div>}
      {shown && shown.days === 0 && <p className="muted small fnum-intro">{t('Nothing logged in this range yet.')}</p>}
      {shown && shown.days > 0 && (
        <>
          <p className="muted small fnum-intro">
            {t(
              'Your daily average over {0} logged days, food and supplements, against the reference for your sex and age. Tap one for details.',
              fmtNum(shown.days)
            )}
          </p>
          {groupReport(shown.items).map(g => (
            <Section
              key={g.status}
              title={STATUS_TITLE[g.status]()}
              footer={
                g.status === 'unknown'
                  ? t(
                      'Most of what you ate does not state these, so the app will not guess. Foods from the USDA list state the most.'
                    )
                  : undefined
              }
            >
              {g.items.map(i => (
                <Fragment key={i.code}>
                  <ItemRow
                    item={i}
                    open={open === i.code}
                    onToggle={() => setOpen(open === i.code ? null : i.code)}
                    onSaved={reload}
                  />
                </Fragment>
              ))}
            </Section>
          ))}
          <p className="muted small fnum-intro">
            <Icon name="info" />{' '}
            {t(
              'Reference values for healthy people from 14 years on (US and Canadian Dietary Reference Intakes). A guide, not medical advice.'
            )}
          </p>
          <Section>
            <Row
              icon="calculator"
              title={t('How your numbers are calculated')}
              accessory="chevron"
              onClick={() => nav('/food/how?from=nutrients')}
            />
          </Section>
        </>
      )}
    </div>
  )
}
