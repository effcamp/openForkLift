import { LaddersButton } from '../components/Ladders.tsx'
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useUI } from '../store/useUI.ts'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.ts'
import { searchWithBrands } from '../lib/brand-search.ts'
import {
  BODYPARTS,
  allExercises,
  byCategories,
  byEquipment,
  togglePick,
  warmSearch,
  similarExercises
} from '@forklift/core/exercises'
import { MUSCLE_NAME } from '@forklift/core/muscles'
import { activeProfile, exAvailable } from '../lib/equipment.ts'
import { NotHereButton } from '../components/MachinePicker.tsx'
import { bestWeightFor } from '@forklift/core/history'
import { fmtNum, exCount, exerciseNameText } from '@forklift/core/format'
import { t, tn, tnf, exerciseNameFor, exerciseNameClass } from '@forklift/core/i18n'
import { said } from '../lib/a11y-name.ts'
import { Thumb } from '../components/Media.tsx'
import { exerciseDetailSheet, addToRoutineSheet, customExSheet } from '../sheets.tsx'
import Icon from '../components/Icon.tsx'
import ExerciseViewToggle from '../components/ExerciseViewToggle.tsx'
import GymHiddenLine from '../components/GymHiddenLine.tsx'
import { Button } from '../components/ui.tsx'
import { tappable, useRevealActiveChip } from '../lib/use-sheet-keyboard.ts'
import { useAutoMore } from '../lib/use-auto-more.ts'
import { isFav, sortFavouritesFirst, sortYoursFirst, usageOf } from '../lib/favourites.ts'
import type { Exercise, State } from '@forklift/core/model'
import { hideRules, hiddenExercises, hiddenIds, visibleExercises, type HideRule } from '@forklift/core/exercise-hiding'
import { confirmSheet } from '../sheets.tsx'
import { EquipmentNote } from '../components/EquipmentNote.tsx'
import {
  bulkHidePlan,
  commitBulkHide,
  unhideEverything,
  unhideExercise,
  unhideList,
  unhideRule,
  libraryCountText
} from '../lib/hidden-exercises.ts'

/** The Filters sheet's choices, worked out from the picks it is given. */
interface FilterOpts {
  catOpts: string[]
  catOn: string[]
  eqOpts: string[]
  eqOn: string[]
  /** What the list shows: hidden exercises (#226) or the rest. */
  hiddenView: boolean
  hiddenCount: number
  /** How many the list shows now, for Hide these / Unhide these. */
  count: number
  narrowed: boolean
}

/** A hide rule in words: "Yoga", "Kettlebell · Upper legs". */
export const ruleLabel = (r: HideRule): string =>
  [...(r.cat ?? []), ...(r.eq ?? []), ...(r.bp ? [r.bp] : [])]
    .map(x => t(x).replace(/^./, c => c.toUpperCase()))
    .join(' · ')

type Profile = ReturnType<typeof activeProfile>
type Change = Partial<{ hv: boolean; cat: (c: string[]) => string[]; eq: (e: string[]) => string[]; bp: string }>

function LibRow({
  e,
  profile,
  showAll,
  hiddenView
}: {
  e: Exercise
  profile: Profile
  showAll: boolean
  hiddenView: boolean
}) {
  const S = useStore(s => s.S)
  const best = bestWeightFor(S, e.id)
  // The row is not a button: its name is, stretched over the row (.tap-main), with Add to my plan
  // a sibling above it (card dismiss pass), so neither tap can land on the other.
  return (
    <div className="item tap-host">
      <Thumb ex={e} />
      <button
        type="button"
        className="grow item-open tap-main"
        aria-haspopup="dialog"
        onClick={() => exerciseDetailSheet(e)}
      >
        <span className={`tt ${exerciseNameClass(e)}`}>
          {isFav(S, e.id) && <Icon name="starFill" className="fav-star" />}
          {exerciseNameFor(e)}
        </span>
        <span className="ss capitalize">
          {t((e.tg && MUSCLE_NAME[e.tg]) || e.tg || e.bp)} · {t(e.eq)}
        </span>
      </button>
      {best > 0 && <span className="tag acc">{fmtNum(best)}</span>}
      {/* "Not at my gym" (#923): this machine off the active gym's list, with Undo. */}
      {profile && !showAll && !hiddenView && <NotHereButton profile={profile} ex={e} />}
      {hiddenView && (
        <button
          type="button"
          className="iconbtn"
          aria-label={t('Unhide “{0}”', said(exerciseNameText(e)))}
          title={t('Unhide')}
          onClick={() => unhideExercise(e)}
        >
          <Icon name="eye" />
        </button>
      )}
      {/* a quiet trailing button (P7): the accent stays on the one action of the screen */}
      <button
        type="button"
        className="iconbtn lib-add"
        aria-label={t('Add “{0}” to my plan', said(exerciseNameText(e)))}
        title={t('Add to my plan')}
        onClick={() => addToRoutineSheet(e)}
      >
        <Icon name="plus" />
      </button>
    </div>
  )
}

function LibHeader({ embedded }: { embedded: boolean }) {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  return (
    <div className={'hdr lib-hdr' + (embedded ? ' lib-embedded' : '')}>
      {!embedded && (
        <div>
          <h1>{t('Exercises')}</h1>
        </div>
      )}
      <div className="row lib-hdr-btns" style={{ gap: 6 }}>
        <Button size="sm" variant="tinted" icon="figureStrength" onClick={() => nav('/muscles')}>
          {t('By muscle')}
        </Button>
        {/* Bodyweight skill chains, easiest to hardest (components/Ladders.tsx), unless their rule is switched off. */}
        <LaddersButton />
      </div>
      {!embedded && <div className="sub lib-count">{libraryCountText(S)}</div>}
    </div>
  )
}

function LibSearch({
  q,
  setQ,
  narrowed,
  count
}: {
  q: string
  setQ: (q: string) => void
  narrowed: boolean
  count: number
}) {
  return (
    <div className="search-row" data-tour="lib-search" style={{ marginBottom: 10 }}>
      <div className={'search' + (narrowed ? ' has-count' : '') + (q ? ' has-clear' : '')}>
        <svg viewBox="0 0 24 24">
          <circle cx="11" cy="11" r="7" />
          <path d="m21 21-4.3-4.3" />
        </svg>
        <input className="input" placeholder={t('Search…')} value={q} onChange={e => setQ(e.target.value)} />
        {narrowed && (
          <span className="search-count" role="status" aria-label={exCount(count)}>
            {fmtNum(count)}
          </span>
        )}
        {q && (
          <button className="clear" onClick={() => setQ('')} aria-label={t('Clear')}>
            <Icon name="xmark" />
          </button>
        )}
      </div>
      <ExerciseViewToggle />
    </div>
  )
}

/* One row of filters (redesign 1.4.5, P7), where there were three: Filters opens the sheet with
    the kind of exercise and the equipment, any choice made there sits beside it as a chip you
    can clear, then the body parts. Nothing is filled while nothing is chosen, and a chosen chip
    is a neutral fill, not the accent. Tapping the chosen body part again shows them all (the
    old "All" chip). Changing body part keeps the equipment filter (issue #71): the eqOn
    fallback above drops it only for the current view if the new body part has nothing under
    it, without forgetting the choice. */
function FilterStrip({
  strip,
  sheetOn,
  openFilters,
  hiddenView,
  catOn,
  eqOn,
  bp,
  change
}: {
  strip: RefObject<HTMLDivElement | null>
  sheetOn: number
  openFilters: () => void
  hiddenView: boolean
  catOn: string[]
  eqOn: string[]
  bp: string
  change: (c: Change) => void
}) {
  return (
    <div className="chips lib-filters" data-tour="lib-filters" ref={strip}>
      <button
        type="button"
        className={'chip nocap ichip lib-fbtn' + (sheetOn ? ' on' : '')}
        aria-haspopup="dialog"
        onClick={openFilters}
      >
        <Icon name="slider" />
        {t('Filters')}
        {sheetOn ? <span className="lib-fn">{sheetOn}</span> : null}
      </button>
      {hiddenView && (
        <button
          type="button"
          className="chip on ichip"
          aria-label={t('Clear') + ': ' + t('Hidden')}
          onClick={() => change({ hv: false })}
        >
          <Icon name="eyeSlash" />
          {t('Hidden')}
          <Icon name="xmark" />
        </button>
      )}
      {catOn.map((x: string) => (
        <button
          key={'c' + x}
          type="button"
          className="chip on ichip"
          aria-label={t('Clear') + ': ' + t(x)}
          onClick={() => change({ cat: c => c.filter(y => y !== x) })}
        >
          {t(x)}
          <Icon name="xmark" />
        </button>
      ))}
      {eqOn.map((x: string) => (
        <button
          key={'e' + x}
          type="button"
          className="chip on ichip"
          aria-label={t('Clear') + ': ' + t(x)}
          onClick={() => change({ eq: e => e.filter(y => y !== x) })}
        >
          {t(x)}
          <Icon name="xmark" />
        </button>
      ))}
      {BODYPARTS.map(b => (
        <button
          key={b}
          className={'chip' + (bp === b ? ' on ichip' : '')}
          aria-pressed={bp === b}
          onClick={() => change({ bp: bp === b ? '' : b })}
        >
          {t(b)}
          {bp === b && <Icon name="xmark" />}
        </button>
      ))}
    </div>
  )
}

// What is hidden as a whole filter, each one tap from coming back, and everything at once.
function HiddenRules({ rules }: { rules: ReturnType<typeof hideRules> }) {
  return (
    <div className="row lib-rules small dim">
      {rules.length > 0 && <span>{t('Hidden as a group:')}</span>}
      {rules.map(r => (
        <button
          key={r.key}
          type="button"
          className="chip nocap ichip"
          aria-label={t('Unhide {0}', ruleLabel(r.rule))}
          onClick={() => unhideRule(r.key, ruleLabel(r.rule))}
        >
          {ruleLabel(r.rule)}
          <Icon name="xmark" />
        </button>
      ))}
      <button type="button" className="chip nocap" style={{ marginInlineStart: 'auto' }} onClick={unhideEverything}>
        {t('Unhide all')}
      </button>
    </div>
  )
}

interface ListProps {
  q: string
  f: Exercise[]
  shown: number
  similar: Exercise[]
  hiddenView: boolean
  hiddenCount: number
  hiddenMatches: number
  gymHidden: number
  profile: Profile
  showHidden: () => void
  showAllGym: () => void
  row: (e: Exercise) => ReactNode
}
function LibList(p: ListProps) {
  const {
    q,
    f,
    shown,
    similar,
    hiddenView,
    hiddenCount,
    hiddenMatches,
    gymHidden,
    profile,
    showHidden,
    showAllGym,
    row
  } = p
  const exerciseView = useStore(s => s.S.exerciseView)
  return (
    <div className={'list' + (exerciseView === 'cards' ? ' ex-grid' : '')}>
      <div
        className="item ex-new"
        data-tour="lib-new"
        {...tappable(() =>
          customExSheet(
            null,
            ex => {
              if (ex) exerciseDetailSheet(ex)
            },
            q.trim()
          )
        )}
      >
        <div className="thumb thumb-x">
          <Icon name="plusCircle" />
        </div>
        <div className="grow">
          <div className="tt">{t('Create your own exercise')}</div>
          <div className="ss">{t('name + body part, and a photo or video if you like')}</div>
        </div>
        <Icon name="plus" className="chev" />
      </div>
      {f.slice(0, shown).map(row)}
      {f.length === 0 && !similar.length && (
        <div className="empty">
          <div className="ico">
            <Icon name={hiddenView && !q.trim() ? 'eye' : 'magnifier'} />
          </div>
          {hiddenView && !hiddenCount ? t('Nothing is hidden') : t('No match')}
        </div>
      )}
      {f.length <= shown && hiddenMatches > 0 && (
        <div className="small dim row" style={{ margin: '10px 4px', gap: 6, alignItems: 'center' }}>
          <span>{tn('{0} hidden exercise matches', '{0} hidden exercises match', hiddenMatches)}</span>
          <button
            type="button"
            className="chip nocap"
            style={{ marginInlineStart: 'auto', padding: '3px 10px', fontSize: 'var(--fs-caption)' }}
            onClick={showHidden}
          >
            {t('Show hidden')}
          </button>
        </div>
      )}
      {f.length <= shown && <GymHiddenLine count={gymHidden} profile={profile} onShowAll={showAllGym} />}
      {similar.length > 0 && (
        <h4 className="sec similar-label">
          {f.length ? t('Similar exercises') : t('No exact match. These come close:')}
        </h4>
      )}
      {similar.map(row)}
    </div>
  )
}

// A search that matches hidden exercises says how many, with a tap to show them.
const hiddenMatchCount = (S: State, bp: string, q: string) =>
  searchWithBrands(
    hiddenExercises(S).filter((e: Exercise) => !bp || e.bp === bp),
    S,
    q
  ).length
const isNarrowed = (q: string, bp: string, eqOn: string[], catOn: string[], hiddenView: boolean) =>
  !!(q.trim() || bp || eqOn.length || catOn.length || hiddenView)
const similarIn = (
  pool: Exercise[],
  S: State,
  bp: string,
  profile: Profile,
  showAll: boolean,
  q: string,
  f: Exercise[]
) =>
  similarExercises(
    pool.filter((e: Exercise) => (!bp || e.bp === bp) && (!profile || showAll || exAvailable(S, e))),
    q,
    f,
    f.length ? 12 : 30
  )

/** The exercise library. `embedded` is Lift's Exercises view (#241): Lift's header holds the
 *  title and the count, so only the header's buttons are shown here. */
export default function Library({ embedded = false }: { embedded?: boolean } = {}) {
  const S = useStore(s => s.S)
  const [q, setQ] = useState('')
  const [bp, setBp] = useState('')
  // Several picks each (Discord): cables or dumbbells, strength or stretching.
  const [eq, setEq] = useState<string[]>([])
  const [cat, setCat] = useState<string[]>([])
  const [showAll, setShowAll] = useState(false) // ignore the active equipment profile for this session
  // The hidden exercises instead of the rest (#226): the Filters sheet's Hidden switch.
  const [hiddenView, setHiddenView] = useState(false)
  const [shown, setShown] = useState(40)
  const bpStrip = useRef<HTMLDivElement>(null)
  const moreRef = useAutoMore(() => setShown(s => s + 40))
  const profile = activeProfile(S)
  const hiddenCount = hiddenIds(S).size
  const rules = hideRules(S)
  // What this screen lists: every exercise you can pick less the hidden ones, or only those.
  const pool = hiddenView ? hiddenExercises(S) : visibleExercises(S)
  // The search words of every exercise, built while the phone is idle before the first letter.
  useEffect(() => {
    warmSearch(allExercises(useStore.getState().S))
  }, [])
  // By name, and by the machine brand you gave it at a gym (#1082, lib/brand-search.ts).
  const inPart = searchWithBrands(
    pool.filter((e: Exercise) => !bp || e.bp === bp),
    S,
    q
  )
  // A search that matches hidden exercises says how many, with a tap to show them.
  const hiddenMatches = q.trim() && !hiddenView && hiddenCount ? hiddenMatchCount(S, bp, q) : 0
  // Kind of exercise (strength, stretching, cardio...), the same fallback as equipment below: a
  // choice the search or body part has narrowed away is ignored for now, never a dead end.
  const { on: catOn, list: base } = byCategories(inPart, cat)
  const eqFiltered = profile && !showAll ? base.filter((e: Exercise) => exAvailable(S, e)) : base
  // What a search found that the gym leaves out, counted under the results.
  const gymHidden = q.trim() ? base.length - eqFiltered.length : 0
  // An equipment pick the search narrowed away is dropped for this view, so you never hit a dead end.
  const { on: eqOn, list: narrowedList } = byEquipment(eqFiltered, eq) as { on: string[]; list: Exercise[] }
  // Favourites float to the top of whatever the filters left (issue #6), the rest keeps its order;
  // while searching, the exercises you have logged or planned follow right after them.
  const usage = useMemo(() => (q.trim() ? usageOf(S) : null), [q, S.routines, S.workouts])
  const f = usage ? sortYoursFirst(narrowedList, S, usage) : sortFavouritesFirst(narrowedList, S)
  useRevealActiveChip(bpStrip, bp)
  // Type and equipment live in the Filters sheet (P7). It works out its own options from the same
  // search and body part, so a choice it offers is never a dead end either.
  const sheetOn = catOn.length + eqOn.length + (hiddenView ? 1 : 0)
  const filtersFor = (c: string[], e: string[], hv: boolean): FilterOpts => {
    const from =
      hv === hiddenView
        ? inPart
        : searchWithBrands(
            (hv ? hiddenExercises(S) : visibleExercises(S)).filter((x: Exercise) => !bp || x.bp === bp),
            S,
            q
          )
    const by = byCategories(from, c)
    const avail = profile && !showAll ? by.list.filter((x: Exercise) => exAvailable(S, x)) : by.list
    const ex = byEquipment(avail, e)
    return {
      catOpts: by.opts,
      catOn: by.on,
      eqOpts: ex.opts,
      eqOn: ex.on,
      hiddenView: hv,
      hiddenCount: hiddenIds(useStore.getState().S).size,
      count: ex.list.length,
      narrowed: !!(q.trim() || bp || by.on.length || ex.on.length)
    }
  }
  // Hide these N (#226): a filter with no search becomes one rule ("every yoga exercise"), so it
  // also covers what the gym filter leaves out; a search hides its matches one by one. Either
  // way favourites and anything logged or in a routine stay, and the confirmation says so.
  const hideShown = (c: string[], e: string[]) => {
    const st = useStore.getState().S
    const ruleOn = !q.trim()
    const rule: HideRule | null = ruleOn
      ? { ...(bp ? { bp } : {}), ...(c.length ? { cat: c } : {}), ...(e.length ? { eq: e } : {}) }
      : null
    const by = byEquipment(byCategories(inPart, c).list, e).list
    const list = profile && !showAll ? by.filter((x: Exercise) => exAvailable(st, x)) : by
    const plan = bulkHidePlan(st, list, rule)
    if (!plan.hidden) {
      useUI.getState().toast(t('Nothing to hide: these are favourites or ones you use.'))
      return
    }
    confirmSheet({
      title: tn('Hide {0} exercise?', 'Hide {0} exercises?', plan.hidden),
      message: (
        <>
          {rule
            ? t('Every exercise under {0} goes from your lists and pickers, at any gym.', ruleLabel(rule))
            : t('They go from your lists and pickers.')}{' '}
          {plan.kept > 0 && tn('{0} favourite or used one stays.', '{0} favourites or used ones stay.', plan.kept)}{' '}
          {t('History and routines stay as they are, and you can unhide them any time under Filters, Hidden.')}
        </>
      ),
      confirmText: t('Hide'),
      onConfirm: () => commitBulkHide(plan.patch, plan.hidden)
    })
  }
  const unhideShown = (c: string[], e: string[]) => {
    const by = byEquipment(byCategories(inPart, c).list, e).list
    const list = profile && !showAll ? by.filter((x: Exercise) => exAvailable(S, x)) : by
    if (list.length === hiddenCount) unhideEverything()
    else unhideList(list)
  }
  const openFilters = () =>
    useUI.getState().openSheet((close: () => void) => (
      <LibraryFilters
        close={close}
        cat={cat}
        eq={eq}
        hiddenView={hiddenView}
        filtersFor={filtersFor}
        onChange={(c: string[], e: string[], hv: boolean) => {
          setCat(c)
          setEq(e)
          setHiddenView(hv)
          setShown(40)
        }}
        onHide={hideShown}
        onUnhide={unhideShown}
      />
    ))
  // A live count at the end of the search field while a search or filter narrows the list
  // (idea and first version: GitLab !31) — how many are left, before scrolling to find out.
  const narrowed = isNarrowed(q, bp, eqOn, catOn, hiddenView)
  // Close but not exact (a typo too many, most of the words, a similar name), under the results
  // once they are all on screen, so a search almost never ends on "No match".
  // Worked out a beat behind the typing (useDeferredValue): the list itself never waits for it.
  const qLate = useDeferredValue(q)
  const similar = q.trim() && qLate === q && f.length <= shown ? similarIn(pool, S, bp, profile, showAll, q, f) : []
  const row = (e: Exercise) => <LibRow key={e.id} e={e} profile={profile} showAll={showAll} hiddenView={hiddenView} />

  return (
    <>
      <LibHeader embedded={embedded} />
      <LibSearch
        q={q}
        setQ={v => {
          setQ(v)
          setShown(40)
        }}
        narrowed={narrowed}
        count={f.length}
      />
      {profile && <EquipmentNote name={profile.name} showAll={showAll} onToggle={() => setShowAll(v => !v)} />}
      <FilterStrip
        strip={bpStrip}
        sheetOn={sheetOn}
        openFilters={openFilters}
        hiddenView={hiddenView}
        catOn={catOn}
        eqOn={eqOn}
        bp={bp}
        change={c => {
          if (c.hv !== undefined) setHiddenView(c.hv)
          if (c.cat) setCat(c.cat)
          if (c.eq) setEq(c.eq)
          if (c.bp !== undefined) setBp(c.bp)
          setShown(40)
        }}
      />
      {hiddenView && hiddenCount > 0 && <HiddenRules rules={rules} />}
      <LibList
        q={q}
        f={f}
        shown={shown}
        similar={similar}
        hiddenView={hiddenView}
        hiddenCount={hiddenCount}
        hiddenMatches={hiddenMatches}
        gymHidden={gymHidden}
        profile={profile}
        showHidden={() => {
          setHiddenView(true)
          setShown(40)
        }}
        showAllGym={() => setShowAll(true)}
        row={row}
      />
      {f.length > shown && (
        <>
          <div style={{ height: 10 }} />
          <Button ref={moreRef} onClick={() => setShown(s => s + 40)}>
            {t('Show more')}
          </Button>
        </>
      )}
    </>
  )
}

// The Library's Filters sheet (P7): the kind of exercise and the equipment, as wrapping chips. Every
// tap filters the list behind it at once; Done only closes.
function LibraryFilters({
  close,
  cat,
  eq,
  hiddenView,
  filtersFor,
  onChange,
  onHide,
  onUnhide
}: {
  close: () => void
  cat: string[]
  eq: string[]
  hiddenView: boolean
  filtersFor: (c: string[], e: string[], hv: boolean) => FilterOpts
  onChange: (c: string[], e: string[], hv: boolean) => void
  onHide: (c: string[], e: string[]) => void
  onUnhide: (c: string[], e: string[]) => void
}) {
  const [c, setC] = useState(cat)
  const [e, setE] = useState(eq)
  const [hv, setHv] = useState(hiddenView)
  // Asked again when the store changes, so the counts follow a hide made from here.
  useStore(s => s.S)
  const { catOpts, catOn, eqOpts, eqOn, hiddenCount, count, narrowed } = filtersFor(c, e, hv)
  const set = (nc: string[], ne: string[], nh = hv) => {
    setC(nc)
    setE(ne)
    setHv(nh)
    onChange(nc, ne, nh)
  }
  return (
    <div className="lib-fsheet">
      <h3>{t('Filters')}</h3>
      {catOpts.length > 1 && (
        <>
          <h4 className="sec">{t('Exercise type')}</h4>
          <div className="chips wrap">
            <button
              type="button"
              className={'chip nocap' + (!catOn.length ? ' on' : '')}
              aria-pressed={!catOn.length}
              onClick={() => set([], e)}
            >
              {t('Any type')}
            </button>
            {catOpts.map(x => (
              <button
                type="button"
                key={x}
                className={'chip' + (catOn.includes(x) ? ' on' : '')}
                aria-pressed={catOn.includes(x)}
                onClick={() => set(togglePick(c, x), e)}
              >
                {t(x)}
              </button>
            ))}
          </div>
        </>
      )}
      {eqOpts.length > 1 && (
        <>
          <h4 className="sec">{t('Equipment')}</h4>
          <div className="chips wrap">
            <button
              type="button"
              className={'chip nocap' + (!eqOn.length ? ' on' : '')}
              aria-pressed={!eqOn.length}
              onClick={() => set(c, [])}
            >
              {t('Any equipment')}
            </button>
            {eqOpts.map(x => (
              <button
                type="button"
                key={x}
                className={'chip' + (eqOn.includes(x) ? ' on' : '')}
                aria-pressed={eqOn.includes(x)}
                onClick={() => set(c, togglePick(e, x))}
              >
                {t(x)}
              </button>
            ))}
          </div>
        </>
      )}
      {/* Hidden exercises (#226): show them instead of the rest, and hide or unhide what is listed. */}
      {(hiddenCount > 0 || hv) && (
        <>
          <h4 className="sec">{t('Show')}</h4>
          <div className="chips wrap">
            <button
              type="button"
              className={'chip nocap' + (!hv ? ' on' : '')}
              aria-pressed={!hv}
              onClick={() => set(c, e, false)}
            >
              {t('Shown')}
            </button>
            <button
              type="button"
              className={'chip nocap' + (hv ? ' on' : '')}
              aria-pressed={hv}
              onClick={() => set(c, e, true)}
            >
              {t('Hidden ({0})', fmtNum(hiddenCount))}
            </button>
          </div>
        </>
      )}
      <div style={{ height: 16 }} />
      {!hv && narrowed && count > 0 && (
        <Button
          icon="eyeSlash"
          style={{ marginBottom: 6 }}
          onClick={() => {
            close()
            onHide(catOn, eqOn)
          }}
        >
          {tnf('Hide this exercise', 'Hide these {0} exercises', count, fmtNum(count))}
        </Button>
      )}
      {hv && count > 0 && (
        <Button
          icon="eye"
          style={{ marginBottom: 6 }}
          onClick={() => {
            close()
            onUnhide(catOn, eqOn)
          }}
        >
          {tnf('Unhide this exercise', 'Unhide these {0} exercises', count, fmtNum(count))}
        </Button>
      )}
      <Button variant="primary" onClick={close}>
        {t('Done')}
      </Button>
      {(catOn.length > 0 || eqOn.length > 0) && (
        <Button variant="ghost" className="dim" style={{ marginTop: 6 }} onClick={() => set([], [])}>
          {t('Clear filters')}
        </Button>
      )}
    </div>
  )
}
