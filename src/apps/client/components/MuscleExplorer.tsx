import { useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import { visibleExercises } from '@forklift/core/exercise-hiding'
import { useStore } from '../store/useStore.ts'
import { searchWithBrands } from '../lib/brand-search.ts'
import { BODYPARTS, byEquipment, togglePick } from '@forklift/core/exercises'
import { activeProfile, exAvailable } from '../lib/equipment.ts'
import { bestWeightFor } from '@forklift/core/history'
import { fmtNum, exCount, exerciseNameText } from '@forklift/core/format'
import { MUSCLES, MUSCLE_NAME, musclesOf } from '@forklift/core/muscles'
import {
  MUSCLE_GROUPS,
  groupTerm,
  groupOfTerm,
  matchesTerms,
  toggleTerm,
  shownMuscles,
  termsWeight
} from '../lib/muscle-filter.ts'
import { t, exerciseNameFor, exerciseNameClass } from '@forklift/core/i18n'
import { nameIn } from '../lib/a11y-name.ts'
import BodyMap from './BodyMap.tsx'
import { Thumb } from './Media.tsx'
import Icon from './Icon.tsx'
import ExerciseViewToggle from './ExerciseViewToggle.tsx'
import { Button, Segmented } from './ui.tsx'
import { useAutoMore } from '../lib/use-auto-more.ts'
import { favIds, isFav, sortFavouritesFirst } from '../lib/favourites.ts'
import { EquipmentNote } from './EquipmentNote.tsx'
import type { Exercise, State } from '@forklift/core/model'

type MuscleGroup = (typeof MUSCLE_GROUPS)[number]

interface MuscleExplorerProps {
  /** Turns a result into a selection (the catalogue pickers). */
  onPick?: (ex: Exercise) => void
  onDetail?: (ex: Exercise) => void
  onPlan?: (ex: Exercise) => void
  onBuild?: (terms: string[]) => void
  pickIcon?: string
  initial?: string | null
}

const FAV = '☆'

type SetN = Dispatch<SetStateAction<number>>

// One pass over the catalogue: asking musclesOf again for each of the muscles (5,632 exercises
// times every muscle) was a 450 ms freeze when the page opened, 1.8 s on a slow phone (QA 1.4.5).
function useMuscleCounts(catalog: Exercise[]) {
  return useMemo(() => {
    const n: Record<string, number> = Object.fromEntries(MUSCLES.map(m => [m, 0]))
    for (const e of catalog) {
      const hit = musclesOf(e)
      for (const m in hit) if (hit[m] && m in n) n[m] = (n[m] ?? 0) + 1
    }
    return n
  }, [catalog])
}

// The body map, the group and muscle chips, all-or-any, and Build a session.
function MuscleCard({
  S,
  lit,
  terms,
  openGroup,
  counts,
  match,
  setMatch,
  setShown,
  pick,
  pickGroup,
  onBuild
}: {
  S: State
  lit: string[]
  terms: string[]
  openGroup: string | null
  counts: Record<string, number>
  match: string
  setMatch: (v: string) => void
  setShown: SetN
  pick: (m: string) => void
  pickGroup: (g: MuscleGroup) => void
  onBuild: ((terms: string[]) => void) | undefined
}) {
  const selected = terms.length > 0
  return (
    <div className="card">
      <BodyMap className="tappable" body={S.body} selected={lit} onMuscle={pick} />
      <div className="chips mx-groups" style={{ marginTop: 10 }} role="group" aria-label={t('Muscle groups')}>
        {MUSCLE_GROUPS.map(g => {
          const single = g.muscles.length === 1
          const on = single ? terms.includes(g.muscles[0] ?? '') : terms.includes(groupTerm(g.id))
          return (
            <button
              key={g.id}
              className={'chip' + (on ? ' on' : '')}
              aria-pressed={on}
              aria-expanded={single ? undefined : openGroup === g.id}
              onClick={() => pickGroup(g)}
            >
              {t(g.name)}
              {!single && <Icon name={openGroup === g.id ? 'chevronUp' : 'chevronDown'} className="mx-chev" />}
            </button>
          )
        })}
      </div>
      <div className="chips" style={{ marginTop: 8 }}>
        {(MUSCLE_GROUPS.find(g => g.id === openGroup)?.muscles ?? MUSCLES).map(m => (
          <button
            key={m}
            className={'chip' + (terms.includes(m) ? ' on' : '')}
            aria-pressed={terms.includes(m)}
            onClick={() => pick(m)}
          >
            {t(MUSCLE_NAME[m] ?? m)} <span className="dim">{counts[m]}</span>
          </button>
        ))}
      </div>
      {terms.length > 1 && (
        <div style={{ marginTop: 10 }}>
          <Segmented
            value={match}
            onChange={v => {
              setMatch(v)
              setShown(40)
            }}
            options={[
              { value: 'all', label: t('All of them') },
              { value: 'any', label: t('Any of them') }
            ]}
          />
        </div>
      )}
      {/* Tap muscles, get a session (components/SessionBuilder.tsx), on the Library's explorer only. */}
      {onBuild && selected && (
        <Button
          variant="primary"
          icon="sparkles"
          className="mx-build"
          onClick={() => onBuild(terms)}
          data-build-session
        >
          {t('Build a session')}
        </Button>
      )}
    </div>
  )
}

// The search over the muscle's exercises, its count and its clear button.
function SearchRow({
  q,
  setQ,
  setShown,
  narrowed,
  count
}: {
  q: string
  setQ: (v: string) => void
  setShown: SetN
  narrowed: boolean
  count: number
}) {
  return (
    <div className="search-row" style={{ marginBottom: 10 }}>
      <div className={'search' + (narrowed ? ' has-count' : '') + (q ? ' has-clear' : '')}>
        <svg viewBox="0 0 24 24">
          <circle cx="11" cy="11" r="7" />
          <path d="m21 21-4.3-4.3" />
        </svg>
        <input
          className="input"
          placeholder={t('Search…')}
          value={q}
          onChange={e => {
            setQ(e.target.value)
            setShown(40)
          }}
        />
        {narrowed && (
          <span className="search-count" role="status" aria-label={exCount(count)}>
            {fmtNum(count)}
          </span>
        )}
        {q && (
          <button
            className="clear"
            onClick={() => {
              setQ('')
              setShown(40)
            }}
            aria-label={t('Clear')}
          >
            <Icon name="xmark" />
          </button>
        )}
      </div>
      <ExerciseViewToggle />
    </div>
  )
}

// Favourites, body part and equipment chips.
function FilterChips({
  S,
  bp,
  setBp,
  favOn,
  favHere,
  eqOpts,
  eqOn,
  setEq,
  setShown
}: {
  S: State
  bp: string
  setBp: (v: string) => void
  favOn: boolean
  favHere: number
  eqOpts: string[]
  eqOn: string[]
  setEq: Dispatch<SetStateAction<string[]>>
  setShown: SetN
}) {
  return (
    <>
      {/* Changing body part keeps the equipment filter (issue #71, same rule as Library): the
      eqOn fallback above drops it only for this view if the new body part has nothing under
      it, without forgetting the choice. "All" clears it, since it spans every body part. */}
      <div className="chips" style={{ marginBottom: eqOpts.length > 1 ? 8 : 12 }}>
        {favIds(S).length > 0 && (
          <button
            className={'chip' + (favOn ? ' on' : '')}
            onClick={() => {
              setBp(FAV)
              setEq([])
              setShown(40)
            }}
          >
            <Icon name="starFill" className="fav-star" />
            {t('Favourites')} ({favHere})
          </button>
        )}
        {/* "Body part: Shoulders" for a screen reader: the muscle groups above have a Shoulders too (P4). */}
        <button
          className={'chip nocap' + (!bp ? ' on' : '')}
          aria-label={nameIn(t('Body part'), t('All'))}
          onClick={() => {
            setBp('')
            setEq([])
            setShown(40)
          }}
        >
          {t('All')}
        </button>
        {BODYPARTS.map(b => (
          <button
            key={b}
            className={'chip' + (bp === b ? ' on' : '')}
            aria-label={nameIn(t('Body part'), t(b))}
            onClick={() => {
              setBp(b)
              setShown(40)
            }}
          >
            {t(b)}
          </button>
        ))}
      </div>
      {eqOpts.length > 1 && (
        <div className="chips" style={{ marginBottom: 12 }}>
          <button
            className={'chip nocap' + (!eqOn.length ? ' on' : '')}
            aria-pressed={!eqOn.length}
            onClick={() => {
              setEq([])
              setShown(40)
            }}
          >
            {t('Any equipment')}
          </button>
          {eqOpts.map(x => (
            <button
              key={x}
              className={'chip' + (eqOn.includes(x) ? ' on' : '')}
              aria-pressed={eqOn.includes(x)}
              onClick={() => {
                setEq(e => togglePick(e, x))
                setShown(40)
              }}
            >
              {t(x)}
            </button>
          ))}
        </div>
      )}
    </>
  )
}

// One exercise: its name opens it (or picks it), with Plan beside it in the Library.
function ExerciseRow({
  S,
  e,
  lit,
  onPick,
  pickIcon,
  choose,
  onPlan
}: {
  S: State
  e: Exercise
  lit: string[]
  onPick: ((ex: Exercise) => void) | undefined
  pickIcon: string
  choose: (ex: Exercise) => void
  onPlan: ((ex: Exercise) => void) | undefined
}) {
  const best = bestWeightFor(S, e.id)
  const w = musclesOf(e)
  const primary = lit.some(m => w[m] === 1)
  // The name is the row's button, stretched over it; Plan is its sibling (card dismiss pass).
  return (
    <div className="item tap-host">
      <Thumb ex={e} />
      <button type="button" className="grow item-open tap-main" onClick={() => choose(e)}>
        <span className={`tt ${exerciseNameClass(e)}`}>
          {isFav(S, e.id) && <Icon name="starFill" className="fav-star" />}
          {exerciseNameFor(e)}
        </span>
        <span className="ss">
          {t(primary ? 'Primary target' : 'Also trains')} ·{' '}
          <span className="capitalize">
            {t((e.tg && MUSCLE_NAME[e.tg]) || e.tg || e.bp || '')} · {t(e.eq ?? '')}
          </span>
        </span>
      </button>
      {onPick ? (
        <Icon name={pickIcon} className="chev" />
      ) : (
        <>
          {best > 0 && <span className="tag acc">{fmtNum(best)}</span>}
          <Button
            size="sm"
            variant="tinted"
            icon="plus"
            aria-label={nameIn(exerciseNameText(e), t('Plan'))}
            onClick={() => onPlan?.(e)}
          >
            {t('Plan')}
          </Button>
        </>
      )}
    </div>
  )
}

// One explorer for the Library and every catalogue picker. Supplying `onPick` turns
// a result into a selection; without it the explorer behaves like the normal Library.
export default function MuscleExplorer({
  onPick,
  onDetail,
  onPlan,
  onBuild,
  pickIcon = 'plus',
  initial = null
}: MuscleExplorerProps) {
  const S = useStore(s => s.S)
  // The filter (#885, #900, lib/muscle-filter.ts): muscles and groups, AND by default. A group
  // chip picks the whole group and opens its muscles in the strip below, to pick one instead.
  const [terms, setTerms] = useState<string[]>(() => (initial ? [initial] : []))
  const [match, setMatch] = useState('all')
  const [openGroup, setOpenGroup] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [bp, setBp] = useState('')
  const [eq, setEq] = useState<string[]>([]) // several picks, as in the Library
  const [shown, setShown] = useState(40)
  const [showAll, setShowAll] = useState(false) // ignore the active equipment profile for this session
  const moreRef = useAutoMore(() => setShown(s => s + 40))
  // Same rule as the Library and the picker: the active equipment profile narrows the catalogue
  // (and the per-muscle counts) unless the user asks for everything.
  const profile = activeProfile(S)
  const catalog = useMemo(() => {
    const all = visibleExercises(S)
    return profile && !showAll ? all.filter(e => exAvailable(S, e)) : all
  }, [S.customEx, S.exMerged, S.exHidden, S.exHideRules, S.equipFilterOn, S.activeEquipId, S.equipProfiles, showAll])
  // One pass over the catalogue: asking musclesOf again for each of the muscles (5,632 exercises
  // times every muscle) was a 450 ms freeze when the page opened, 1.8 s on a slow phone (QA 1.4.5).
  const counts = useMuscleCounts(catalog)
  const reset = () => {
    setEq([])
    setShown(40)
  }
  const pick = (muscle: string) => {
    setTerms(cur => toggleTerm(cur, muscle))
    reset()
  }
  const pickGroup = (g: MuscleGroup) => {
    // A group of one muscle is just that muscle.
    const only = g.muscles.length === 1 ? g.muscles[0] : undefined
    if (only) {
      pick(only)
      return
    }
    const term = groupTerm(g.id)
    const on = terms.includes(term)
    setTerms(cur => toggleTerm(cur, term))
    setOpenGroup(on && openGroup === g.id ? null : g.id)
    reset()
  }
  const clearAll = () => {
    setTerms([])
    setOpenGroup(null)
    reset()
  }
  const selected = terms.length > 0
  const lit = shownMuscles(terms)
  const termName = (term: string) => {
    const g = groupOfTerm(term)
    return g ? t(g.name) : t(MUSCLE_NAME[term] ?? term)
  }
  const targeted = useMemo(() => {
    if (!terms.length) return []
    const hits = catalog.filter(e => matchesTerms(musclesOf(e), terms, match))
    // One muscle keeps the catalogue's order; a group or several rank by the most-worked of them.
    if (terms.length === 1 && !groupOfTerm(terms[0])) return hits
    return hits
      .map((e, i) => ({ e, w: termsWeight(musclesOf(e), terms), i }))
      .sort((a, b) => b.w - a.w || a.i - b.i)
      .map(x => x.e)
  }, [catalog, terms, match])
  // The picker's Favourites chip (#669), here for the chosen muscle: '☆' in place of a body part.
  const favOn = bp === FAV
  const favHere = targeted.filter(e => isFav(S, e.id)).length
  const base = searchWithBrands(
    targeted.filter(e => (favOn ? isFav(S, e.id) : !bp || e.bp === bp)),
    S,
    q
  )
  const { opts: eqOpts, on: eqOn, list: byEq } = byEquipment(base, eq)
  // Favourites float to the top of whatever the filters left (issue #6), the rest keeps its order.
  const exercises = sortFavouritesFirst<Exercise>(byEq, S)
  const choose = (ex: Exercise) => (onPick ? onPick(ex) : onDetail?.(ex))
  // The live count and the × of the Library's search (#338): the count while a search or a
  // filter narrows the muscle's list, the × while there is text.
  const narrowed = !!(q.trim() || bp || eqOn.length || terms.length > 1)

  return (
    <>
      {profile && (
        <EquipmentNote
          name={profile.name}
          showAll={showAll}
          onToggle={() => {
            setShowAll(v => !v)
            setEq([])
            setShown(40)
          }}
        />
      )}
      <MuscleCard
        S={S}
        lit={lit}
        terms={terms}
        openGroup={openGroup}
        counts={counts}
        match={match}
        setMatch={setMatch}
        setShown={setShown}
        pick={pick}
        pickGroup={pickGroup}
        onBuild={onBuild}
      />

      {!selected && onPick && (
        <div className="empty">
          <div className="ico">
            <Icon name="figureStrength" />
          </div>
          {t('Choose a muscle to see exercises that train it.')}
        </div>
      )}

      {selected && (
        <>
          <div className="row between" style={{ margin: '2px 0 10px' }}>
            <h4 className="sec" style={{ margin: 0 }}>
              {t('Exercises for {0}', terms.map(termName).join(match === 'all' ? ' + ' : ' / '))}
            </h4>
            <Button size="sm" variant="ghost" onClick={clearAll}>
              {t('Clear selection')}
            </Button>
          </div>
          <SearchRow q={q} setQ={setQ} setShown={setShown} narrowed={narrowed} count={exercises.length} />
          <FilterChips
            S={S}
            bp={bp}
            setBp={setBp}
            favOn={favOn}
            favHere={favHere}
            eqOpts={eqOpts}
            eqOn={eqOn}
            setEq={setEq}
            setShown={setShown}
          />
          <div className={'list' + (S.exerciseView === 'cards' ? ' ex-grid' : '')}>
            {exercises.slice(0, shown).map(e => (
              <ExerciseRow
                key={e.id}
                S={S}
                e={e}
                lit={lit}
                onPick={onPick}
                pickIcon={pickIcon}
                choose={choose}
                onPlan={onPlan}
              />
            ))}
            {exercises.length === 0 && (
              <div className="empty">
                <div className="ico">
                  <Icon name="magnifier" />
                </div>
                {t('No match')}
              </div>
            )}
          </div>
          {exercises.length > shown && (
            <>
              <div style={{ height: 10 }} />
              <Button ref={moreRef} onClick={() => setShown(s => s + 40)}>
                {t('Show more')}
              </Button>
            </>
          )}
        </>
      )}
    </>
  )
}
