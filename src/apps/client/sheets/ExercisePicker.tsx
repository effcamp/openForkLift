import { visibleExercises } from '@forklift/core/exercise-hiding'
import { useDeferredValue, useEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore.ts'
import { searchWithBrands } from '../lib/brand-search.ts'
import {
  EXIDX,
  BODYPARTS,
  allExercises,
  byCategories,
  byEquipment,
  togglePick,
  warmSearch,
  similarExercises
} from '@forklift/core/exercises'
import { activeProfile, exAvailable } from '../lib/equipment.ts'
import { NotHereButton } from '../components/MachinePicker.tsx'
import { fmtNum, exerciseNameText, exCount } from '@forklift/core/format'
import { t, exerciseNameFor, exerciseNameClass } from '@forklift/core/i18n'
import { nameIn } from '../lib/a11y-name.ts'
import { Thumb } from '../components/Media.tsx'
import Icon from '../components/Icon.tsx'
import { Button, SelectRow } from '../components/ui.tsx'
import MuscleExplorer from '../components/MuscleExplorer.tsx'
import GymHiddenLine from '../components/GymHiddenLine.tsx'
import ExerciseViewToggle from '../components/ExerciseViewToggle.tsx'
import { sameMuscleFirst, swapMuscleOf } from '../lib/similar-exercises.ts'
import { suggestedSubstitutes, relatedSubstitutes } from '../lib/exercise-substitutes.ts'
import { MUSCLE_NAME } from '@forklift/core/muscles'
import { useSheetKeyboard, useRevealActiveChip, tappable } from '../lib/use-sheet-keyboard.ts'
import { useAutoMore } from '../lib/use-auto-more.ts'
import { isFav, sortFavouritesFirst, sortYoursFirst } from '../lib/favourites.ts'
import { EquipmentNote } from '../components/EquipmentNote.tsx'
import type { Exercise, State } from '@forklift/core/model'
import { customExSheet } from './CustomExerciseSheet.tsx'
import { ui } from './shared.ts'

/* ============================ exercise picker ============================ */
// Exercises already used in your routines or past workouts (for the "Chosen" filter + a marker).
function usageMap(st: State) {
  const u: Record<string, number> = {}
  st.routines.forEach(r =>
    r.ex.forEach(e => {
      u[e.id] = (u[e.id] || 0) + 1
    })
  )
  st.workouts.forEach(w =>
    w.entries.forEach(e => {
      u[e.id] = (u[e.id] || 0) + 1
    })
  )
  return u
}
// The swap pickers' own scope (#473): exercises sharing the swapped exercise's target muscle.
const SAME = '≈'
/** What a pick hands back: the exercise, and true for the quick add (default settings). */
export type OnPick = (ex: Exercise, quick?: boolean) => void
export interface PickerOpts {
  title?: string
  like?: string | null
  actionIcon?: string
  backups?: string[] | null
}
function ExercisePicker({ onPick, title, like, actionIcon, backups }: PickerOpts & { onPick: OnPick }) {
  const st = useStore(s => s.S)
  const isSwap =
    !!like ||
    title === t('Swap exercise') ||
    title === t('Replace exercise') ||
    title === 'Swap exercise' ||
    title === 'Replace exercise'
  const quickIcon = actionIcon || (isSwap ? 'swap' : 'plus')
  const quickLabel = (e: Exercise) =>
    isSwap
      ? title
        ? `${title}: ${exerciseNameText(e)}`
        : `${t('Swap exercise')}: ${exerciseNameText(e)}`
      : t('Add “{0}”', exerciseNameText(e))
  const usage = usageMap(st)
  const [q, setQ] = useState('')
  const backupList = (Array.isArray(backups) ? backups : []).map(id => EXIDX[id]).filter((e): e is Exercise => !!e)
  // What a swap is away from: the picker opens on what trains the same muscle, if anything you
  // can use does, and "All" is one tap back to everything. Suggested substitutes (#674) lead
  // whichever list that is.
  const likeEx = like ? EXIDX[like] || allExercises(st).find(e => e.id === like) || null : null
  // A muscle nothing else trains gets no chip at all rather than one that lists nothing.
  const likeTg =
    swapMuscleOf(likeEx) && sameMuscleFirst(visibleExercises(st), likeEx).length ? swapMuscleOf(likeEx) : ''
  const [bp, setBp] = useState<string>(() => {
    if (!likeTg) return ''
    const prof = activeProfile(st)
    return sameMuscleFirst(visibleExercises(st), likeEx).some(e => !prof || exAvailable(st, e)) ? SAME : ''
  }) // '' = all, '★' = chosen, '☆' = favourites, '≈' = same muscle, else a body part
  const [eq, setEq] = useState<string[]>([]) // [] = any equipment, else any of the picks (Discord)
  const [cat, setCat] = useState<string[]>([]) // [] = any type, likewise
  const [showAll, setShowAll] = useState(false)
  // The gym a swap's list is filtered for (#674): null follows the active gym from Settings, ''
  // is all equipment, else a profile's id. Picking one here only filters this list. Switching
  // the gym for real stays in Settings, so a swap at a friend's gym never changes what your
  // own sessions, Home and the gym reminder think you have.
  const [gym, setGym] = useState<string | null>(null)
  const [shown, setShown] = useState(50)
  const [byMuscle, setByMuscle] = useState(false)
  const searchRef = useRef<HTMLInputElement>(null)
  const bpStrip = useRef<HTMLDivElement>(null),
    eqStrip = useRef<HTMLDivElement>(null),
    catStrip = useRef<HTMLDivElement>(null)
  const onSearchFocus = useSheetKeyboard(searchRef)
  const moreRef = useAutoMore(() => setShown(s => s + 50))
  // Hidden exercises (#226) are left out of the picker, its search and its suggestions.
  const all = visibleExercises(st).filter(e => e.id !== like)
  // The search words, built while the phone is idle before the first letter (review 1.4.6).
  useEffect(() => {
    warmSearch(all)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const gymS = gym == null ? st : { ...st, equipFilterOn: !!gym, activeEquipId: gym || st.activeEquipId }
  const profile = activeProfile(gymS)
  const profiles = st.equipProfiles || []
  const inScope = (e: Exercise) => (bp === '★' ? usage[e.id] : bp === '☆' ? isFav(st, e.id) : !bp || e.bp === bp)
  // By name, and by the machine brand you gave it at a gym (#1082, lib/brand-search.ts).
  let inPart = searchWithBrands(bp === SAME ? sameMuscleFirst(all, likeEx) : all.filter(inScope), st, q)
  if (bp === '★')
    inPart = [...inPart].sort(
      (a, b) => usage[b.id]! - usage[a.id]! || exerciseNameFor(a).localeCompare(exerciseNameFor(b))
    )
  // The Library's Type row (issue #521), with its fallback: a type the search or muscle group
  // narrowed away is ignored for this view, not forgotten.
  const { opts: catOpts, on: catOn, list: base } = byCategories(inPart, cat)
  const eqFiltered = profile && !showAll ? base.filter(e => exAvailable(gymS, e)) : base
  // What a search found that the gym leaves out, counted under the results.
  const gymHidden = q.trim() ? base.length - eqFiltered.length : 0
  // An equipment pick the search narrowed away is dropped for this view, so you never hit a dead end.
  const { opts: eqOpts, on: eqOn, list: narrowedList } = byEquipment(eqFiltered, eq)
  // Favourites float to the top of whatever the filters left (issue #6), the rest keeps its order.
  // On the same-muscle list the equipment order wins: what is on the same kit comes first,
  // favourites leading within each half.
  // While searching, what you have logged or planned follows right after them.
  const ranked = q.trim() ? sortYoursFirst(narrowedList, st, usage) : sortFavouritesFirst(narrowedList, st)
  const f = bp === SAME ? sameMuscleFirst(ranked, likeEx) : ranked
  const showSuggestions = !!like && !q.trim() && bp !== '★' && bp !== '☆'
  // A planned backup is already listed first, so it is not suggested a second time.
  const pool = backupList.length && !q.trim() ? f.filter(e => !backupList.includes(e)) : f
  const closeMatches = showSuggestions ? suggestedSubstitutes(pool, likeEx) : []
  const suggested = closeMatches.length ? closeMatches : showSuggestions ? relatedSubstitutes(pool, likeEx) : []
  const remaining = f.filter(e => !suggested.includes(e))
  const chosenCount = Object.keys(usage).length
  const favCount = (st.favEx || []).length
  const special = bp === '★' || bp === '☆'
  // The Library's live result count (GitLab !31), for the same reason: how many are left.
  const narrowed = !!(q.trim() || bp || eqOn.length || catOn.length)
  useRevealActiveChip(bpStrip, bp)
  useRevealActiveChip(eqStrip, eqOn.join())
  useRevealActiveChip(catStrip, catOn.join())
  // Close but not exact (a typo too many, most of the words, a similar name), listed under the
  // results once you have scrolled to their end, so a search almost never ends on nothing.
  // Worked out a beat behind the typing (useDeferredValue): the list itself never waits for it.
  const qLate = useDeferredValue(q)
  const similar =
    q.trim() && qLate === q && !special && f.length <= shown
      ? similarExercises(
          (profile && !showAll ? all.filter(e => exAvailable(gymS, e)) : all).filter(
            e => bp === SAME || !bp || e.bp === bp
          ),
          q,
          f,
          f.length ? 12 : 30
        )
      : []
  // The name opens the config sheet, stretched over the row; the quick add is its sibling (card dismiss pass).
  const pickRow = (e: Exercise) => (
    <div key={e.id} className="item tap-host">
      <Thumb ex={e} />
      <button type="button" className="grow item-open tap-main" onClick={() => onPick(e)}>
        <span className={`tt ${exerciseNameClass(e)}`}>
          {isFav(st, e.id) && <Icon name="starFill" className="fav-star" />}
          {exerciseNameFor(e)}
        </span>
        <span className="ss capitalize">
          {t(MUSCLE_NAME[e.tg ?? ''] || e.tg || e.bp)} · {t(e.eq)}
        </span>
      </button>
      {/* Accent tag = already in a routine/log ("Chosen"); the yellow star by the name = favourite. */}
      {usage[e.id] && (
        <span className="tag acc">
          <Icon name="starFill" />
        </span>
      )}
      {/* "Not at my gym" (#923): takes this machine out of the gym the list is filtered for. */}
      {profile && !showAll && <NotHereButton profile={profile} ex={e} />}
      {/* A "+" or "swap" glyph reads as "commit this now" — it used to just open the same detail sheet as
            tapping the row, so it added nothing until you'd scrolled past the sets/reps config
            and found the real button. Now it does what it looks like: commits with the default
            config right away. In a swap or replace flow (#561), the opposed-arrows glyph makes it clear
            this replaces the chosen exercise rather than adding a new one. Tapping the row itself still
            opens the detail/config sheet, for when you want to set sets/reps before committing. */}
      <button
        type="button"
        className="iconbtn chev"
        aria-label={quickLabel(e)}
        style={{ padding: 8, margin: -8 }}
        onClick={() => onPick(e, true)}
      >
        <Icon name={quickIcon} />
      </button>
    </div>
  )
  if (byMuscle)
    return (
      <>
        <div className="row between" style={{ marginBottom: 10 }}>
          <h3>{title || t('Add exercise')}</h3>
          <Button size="sm" variant="ghost" onClick={() => setByMuscle(false)}>
            {t('All')}
          </Button>
        </div>
        <MuscleExplorer onPick={onPick} pickIcon={quickIcon} />
      </>
    )

  return (
    <>
      <div className="row between" style={{ marginBottom: 10 }}>
        <h3>{title || t('Add exercise')}</h3>
        <Button size="sm" variant="tinted" icon="figureStrength" onClick={() => setByMuscle(true)}>
          {t('By muscle')}
        </Button>
      </div>
      {likeEx && (
        <p className="small dim" style={{ margin: '0 0 12px' }}>
          {t('Replacing {0}', exerciseNameFor(likeEx))}
        </p>
      )}
      {like && profiles.length > 0 && (
        <div className="sect-b" style={{ marginBottom: 12 }}>
          <SelectRow
            icon="house"
            title={t('Gym')}
            value={profiles.some(p => p.id === profile?.id) ? profile!.id : ''}
            options={[
              { value: '', label: t('All equipment') },
              ...profiles.map(p => ({ value: p.id, label: p.name ?? '' }))
            ]}
            onChange={id => {
              setGym(id)
              setShowAll(false)
              setEq([])
              setCat([])
              setShown(50)
            }}
          />
          <p className="small dim" style={{ margin: '6px 4px 0' }}>
            {t('Just for this list. Your gym in Settings stays put.')}
          </p>
        </div>
      )}
      {/* .picker-search is what index.css keys the keyboard-aware sheet layout on: the sheet
        lifts above the keys and the search stays put while the list scrolls under it. */}
      <div className="picker-search">
        <div className="search-row">
          <div className={'search' + (narrowed ? ' has-count' : '') + (q ? ' has-clear' : '')}>
            <svg viewBox="0 0 24 24">
              <circle cx="11" cy="11" r="7" />
              <path d="m21 21-4.3-4.3" />
            </svg>
            <input
              ref={searchRef}
              className="input"
              placeholder={t('Search {0} exercises…', all.length)}
              value={q}
              onFocus={onSearchFocus}
              onChange={e => {
                setQ(e.target.value)
                setShown(50)
              }}
            />
            {narrowed && (
              <span className="search-count" role="status" aria-label={exCount(f.length)}>
                {fmtNum(f.length)}
              </span>
            )}
            {q && (
              <button
                className="clear"
                onClick={() => {
                  setQ('')
                  setShown(50)
                }}
                aria-label={t('Clear')}
              >
                <Icon name="xmark" />
              </button>
            )}
          </div>
          <ExerciseViewToggle />
        </div>
      </div>
      {profile && !(like && profiles.length) && (
        <EquipmentNote name={profile.name} showAll={showAll} margin="8px 0 2px" onToggle={() => setShowAll(v => !v)} />
      )}
      {/* Changing muscle group keeps the equipment filter: if it still has exercises under the new
        group the filter stays applied, and if not the eqOn fallback above drops it for this view
        without forgetting the choice (issue #71). The favourites/chosen chips still clear it —
        those are cross-body-part views where a stale equipment filter would be confusing. */}
      <div
        className="chips"
        ref={bpStrip}
        style={{ margin: eqOpts.length > 1 || catOpts.length > 1 ? '10px 0 6px' : '10px 0' }}
      >
        {likeTg && (
          <button
            className={'chip nocap' + (bp === SAME ? ' on' : '')}
            onClick={() => {
              setBp(SAME)
              setShown(50)
            }}
          >
            <Icon
              name="figureStrength"
              style={{
                fontSize: 'var(--fs-caption)',
                display: 'inline-block',
                marginInlineEnd: 4,
                verticalAlign: '-1px'
              }}
            />
            {t('Same muscle: {0}', t(MUSCLE_NAME[likeTg] || likeTg))}
          </button>
        )}
        {favCount > 0 && (
          <button
            className={'chip' + (bp === '☆' ? ' on' : '')}
            onClick={() => {
              setBp('☆')
              setEq([])
              setShown(50)
            }}
          >
            <Icon name="starFill" className="fav-star" />
            {t('Favourites')} ({favCount})
          </button>
        )}
        {chosenCount > 0 && (
          <button
            className={'chip' + (bp === '★' ? ' on' : '')}
            onClick={() => {
              setBp('★')
              setEq([])
              setShown(50)
            }}
          >
            <Icon
              name="starFill"
              style={{
                fontSize: 'var(--fs-caption)',
                display: 'inline-block',
                marginInlineEnd: 4,
                verticalAlign: '-1px'
              }}
            />
            {t('Chosen')} ({chosenCount})
          </button>
        )}
        <button
          className={'chip nocap' + (!bp ? ' on' : '')}
          onClick={() => {
            setBp('')
            setShown(50)
          }}
        >
          {t('All')}
        </button>
        {BODYPARTS.map(b => (
          <button
            key={b}
            className={'chip' + (bp === b ? ' on' : '')}
            onClick={() => {
              setBp(b)
              setShown(50)
            }}
          >
            {t(b)}
          </button>
        ))}
      </div>
      {catOpts.length > 1 && (
        <div className="chips" ref={catStrip} style={{ marginBottom: eqOpts.length > 1 ? 6 : 10 }}>
          <button
            className={'chip nocap' + (!catOn.length ? ' on' : '')}
            aria-pressed={!catOn.length}
            onClick={() => {
              setCat([])
              setShown(50)
            }}
          >
            {t('Any type')}
          </button>
          {catOpts.map(x => (
            <button
              key={x}
              className={'chip' + (catOn.includes(x) ? ' on' : '')}
              aria-pressed={catOn.includes(x)}
              aria-label={nameIn(t('Exercise type'), t(x))}
              onClick={() => {
                setCat(c => togglePick(c, x))
                setShown(50)
              }}
            >
              {t(x)}
            </button>
          ))}
        </div>
      )}
      {eqOpts.length > 1 && (
        <div className="chips" ref={eqStrip} style={{ marginBottom: 10 }}>
          <button
            className={'chip nocap' + (!eqOn.length ? ' on' : '')}
            aria-pressed={!eqOn.length}
            onClick={() => {
              setEq([])
              setShown(50)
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
                setShown(50)
              }}
            >
              {t(x)}
            </button>
          ))}
        </div>
      )}
      {/* The slot's planned substitutes, first, while nothing is typed: the plan already knows. */}
      {backupList.length > 0 && !q.trim() && (
        <>
          <h4 className="sec">{t('Your backups')}</h4>
          <div className={'list' + (st.exerciseView === 'cards' ? ' ex-grid' : '')}>{backupList.map(pickRow)}</div>
          {!like && <h4 className="sec">{t('Everything else')}</h4>}
        </>
      )}
      {showSuggestions && (
        <section aria-label={t('Suggested substitutes')}>
          <h4 className="sec">{t('Suggested substitutes')}</h4>
          <p className="small dim" style={{ margin: '0 0 8px' }}>
            {closeMatches.length
              ? t('Same movement and muscle')
              : suggested.length
                ? suggested.some(e => e.cat !== likeEx!.cat)
                  ? t('Same muscle, different exercise type. Check suitability.')
                  : suggested.some(e => e.tg !== likeEx!.tg)
                    ? t('Related muscles and exercise type. The movement may differ.')
                    : t('Same muscle and exercise type. The movement may differ.')
                : t('No suitable suggestions with these filters. Browse below or change gym.')}
          </p>
          <div className={'list' + (st.exerciseView === 'cards' ? ' ex-grid' : '')}>{suggested.map(pickRow)}</div>
        </section>
      )}
      {like && (
        <h4 className="sec">
          {q.trim()
            ? t('Search results')
            : bp === SAME
              ? t('Same muscle: {0}', t(MUSCLE_NAME[likeTg] || likeTg))
              : suggested.length || backupList.length
                ? t('All other exercises')
                : t('All exercises')}
        </h4>
      )}
      <div className={'list' + (st.exerciseView === 'cards' ? ' ex-grid' : '')}>
        {!special && (
          <div className="item ex-new" {...tappable(() => customExSheet(null, ex => onPick(ex!), q.trim()))}>
            <div className="thumb thumb-x">
              <Icon name="plusCircle" />
            </div>
            <div className="grow">
              <div className="tt">{t('Create your own exercise')}</div>
              <div className="ss">{t('name + body part, and a photo or video if you like')}</div>
            </div>
            <Icon name="plus" className="chev" />
          </div>
        )}
        {remaining.slice(0, shown).map(pickRow)}
        {f.length === 0 && !special && (
          <div className="empty">{t('No matches. Try another search or equipment profile.')}</div>
        )}
        {f.length === 0 && bp === '★' && (
          <div className="empty">{t('Nothing picked yet. Add some exercises and they’ll show up here.')}</div>
        )}
        {f.length === 0 && bp === '☆' && (
          <div className="empty">{t('No favourites yet. Tap the star on an exercise to add one.')}</div>
        )}
        {remaining.length <= shown && (
          <GymHiddenLine count={gymHidden} profile={profile} onShowAll={() => setShowAll(true)} />
        )}
        {similar.length > 0 && (
          <h4 className="sec similar-label">
            {f.length ? t('Similar exercises') : t('No exact match. These come close:')}
          </h4>
        )}
        {similar.map(pickRow)}
      </div>
      {remaining.length > shown && (
        <>
          <div style={{ height: 8 }} />
          <Button ref={moreRef} onClick={() => setShown(s => s + 50)}>
            {t('Show more')}
          </Button>
        </>
      )}
    </>
  )
}
// `title` names what the pick is for when it is not an add — the routine editor's Replace (#110).
// `like` is the exercise a swap or a replace is away from: the picker then opens on the ones that
// train the same muscle, same equipment first (#473), with suggested substitutes on top and a gym
// choice that filters only this list (#674).
// `backups`: the slot's planned substitutes (lib/routine-backups.ts), listed first in a swap.
export const exercisePicker = (onPick: OnPick, { title, like, actionIcon, backups }: PickerOpts = {}) =>
  ui().openSheet(() => (
    <ExercisePicker onPick={onPick} title={title} like={like} actionIcon={actionIcon} backups={backups} />
  ))
