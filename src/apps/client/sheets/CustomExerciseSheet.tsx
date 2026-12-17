import { useRef, useState } from 'react'
import { useStore } from '../store/useStore.ts'
import { editGymRecords } from '../store/gym-records.ts'
import { EXIDX, BODYPARTS, allExercises } from '@forklift/core/exercises'
import { ALL_EQUIPMENT, kitOf, knownKit } from '../lib/equipment.ts'
import { uid } from '@forklift/core/format'
import { cleanupSg } from '@forklift/core/history'
import { t } from '@forklift/core/i18n'
import CustomMediaField from '../components/CustomMediaField.tsx'
import { cleanUrl } from '@forklift/core/media-refs'
import KitChips from '../components/KitChips.tsx'
import { normalizeAliases } from '@forklift/core/exercise-aliases'
import { ExerciseAliasesField, ExerciseAliasesLink } from '../components/ExerciseAliases.tsx'
import Icon from '../components/Icon.tsx'
import { Button, MultiSelectRow } from '../components/ui.tsx'
import {
  exerciseMuscleSnapshot,
  MUSCLES,
  MUSCLE_NAME,
  muscleGroupsOf,
  hasExplicitMuscleMetadata,
  inMuscleOrder,
  MUSCLE_MODEL
} from '@forklift/core/muscles'
import { useSheetKeyboard } from '../lib/use-sheet-keyboard.ts'
import type { Exercise } from '@forklift/core/model'
import { confirmSheet } from './ConfirmSheet.tsx'
import { toast, S, update, ui } from './shared.ts'

/* ============================ custom exercises (issue #11) ============================ */
// Name + body part is all it takes — the exercise then behaves like any built-in one
// (planning, logging, PRs, stats). A link to a video or guide is optional
// (components/CustomMediaField.tsx), cleaned on save and again whenever it is opened. Its own
// photo, GIF or video is cut (FEATURES.md #32); a file an older version kept is left as it is.
function CustomExForm({
  existing,
  prefill,
  onDone,
  close
}: {
  existing?: Exercise | null
  prefill?: string
  onDone?: ((ex: Exercise | undefined) => void) | null
  close: () => void
}) {
  const nameRef = useRef<HTMLInputElement>(null)
  const onNameFocus = useSheetKeyboard(nameRef)
  const [n, setN] = useState(existing ? existing.n : prefill || '')
  const [aliases, setAliases] = useState(() => normalizeAliases(existing?.aliases).join(', '))
  const [aliasesOpen, setAliasesOpen] = useState(false)
  const [bp, setBp] = useState<string>(existing ? (existing.bp ?? '') : '')
  const [eq, setEq] = useState<string>(existing ? existing.eq || '' : '')
  // Your own kit it needs (#323): it then shows only at gyms whose profile has it.
  const [kit, setKit] = useState(() => kitOf(existing))
  const knownKitList = knownKit(useStore.getState().S)
  const storedEq =
    existing && typeof existing.eq === 'string' && existing.eq && !ALL_EQUIPMENT.includes(existing.eq)
      ? existing.eq
      : null
  const [desc, setDesc] = useState(existing ? existing.desc || '' : '')
  const [url, setUrl] = useState(existing && typeof existing.url === 'string' ? existing.url : '')
  const onMedia = (patch: { url?: string }) => {
    if ('url' in patch) setUrl(patch.url ?? '')
  }
  // Saved before the 1.4.5 split (#638, no `mv: 2`): "Lats & upper back" was one muscle, so it
  // opens as both. A plain "Shoulders" stays as it is, a chip of its own until it is swapped for a head.
  const legacyEx = !!existing && existing.mv !== MUSCLE_MODEL
  const fromLegacy = (list: string[]) =>
    legacyEx ? [...new Set(list.flatMap(m => (m === 'upper-back' ? ['lats', 'upper-back'] : [m])))] : list
  const [primaries, setPrimaries] = useState<string[]>(() => {
    if (existing && Array.isArray(existing.primaries) && existing.primaries.length)
      return fromLegacy([...existing.primaries])
    if (existing?.bp === 'cardio') return ['cardiovascular system']
    const norm = hasExplicitMuscleMetadata(existing || {}) ? muscleGroupsOf(existing || {}) : []
    return norm.slice(0, 1)
  })
  const [secondaries, setSecondaries] = useState<string[]>(() => {
    if (existing && Array.isArray(existing.primaries) && existing.primaries.length)
      return fromLegacy([...(existing.secondaries || [])])
    const norm = hasExplicitMuscleMetadata(existing || {}) ? muscleGroupsOf(existing || {}) : []
    return norm.slice(1)
  })
  // Every primary chip this sheet saw a tap on, in that order. `primaries` alone cannot say what the
  // user reached for first: an existing exercise seeds it in the map's order, because that is how the
  // muscles are stored. The taps are the only record of the user's own order, and they decide the
  // target when the one the exercise had is un-ticked.
  const [primaryTaps, setPrimaryTaps] = useState<string[]>([])
  // The map's muscles, plus the whole shoulder while an older exercise still names it.
  const chipMuscles = [...primaries, ...secondaries].includes('deltoids')
    ? inMuscleOrder([...MUSCLES, 'deltoids'])
    : MUSCLES
  const togglePrimary = (value: string) => {
    setPrimaryTaps(current => [...current, value])
    setPrimaries(current => (current.includes(value) ? current.filter(m => m !== value) : [...current, value]))
  }
  const toggleSecondary = (value: string) =>
    setSecondaries(current => (current.includes(value) ? current.filter(m => m !== value) : [...current, value]))
  const save = () => {
    const name = n.trim()
    if (!name) {
      toast(t('Give it a name'))
      return
    }
    if (!bp) {
      toast(t('Pick a body part'))
      return
    }
    if (!eq) {
      toast(t('Pick equipment'))
      return
    }
    // An exercise kept under its own name is not a duplicate, even when the catalogue has one
    // spelled the same (an imported "trap bar deadlift"): only a new or changed name is checked.
    const renamed =
      !existing ||
      name.toLowerCase() !==
        String(existing.n || '')
          .trim()
          .toLowerCase()
    const dup =
      renamed && allExercises(S()).find(e => e.n.toLowerCase() === name.toLowerCase() && e.id !== (existing || {}).id)
    if (dup) {
      toast(t('“{0}” already exists', dup.n))
      return
    }
    const d = desc.trim().slice(0, 1000)
    // An empty field removes the link; anything else has to be a web address.
    const link = url.trim() ? cleanUrl(url) : null
    if (url.trim() && !link) {
      toast(t('That link is not a web address'))
      return
    }
    // Stored in the map's order, not the order the chips were tapped in — the tags on the exercise
    // used to shuffle with every edit.
    const prim = bp === 'cardio' ? ['cardiovascular system'] : inMuscleOrder(primaries)
    const sm = inMuscleOrder(secondaries.filter(m => !prim.includes(m)))
    const groups = [...prim, ...sm]
    // The one-word target (the library row, the picker, the Muscles view) is not the sorted list's
    // head — a hip thrust with Traps as an extra primary is not a Traps exercise. It is the primary
    // tapped first, and an edit keeps the exercise's target as long as that muscle is still a primary.
    // Once that muscle is gone the next answer is the first one tapped here that survived — a tap that
    // only turned a chip off says nothing and is skipped with it. The sorted list is the last resort,
    // for the user who drops the target and adds nothing in its place.
    const tg =
      existing && prim.includes(existing.tg!) ? existing.tg! : primaryTaps.find(m => prim.includes(m)) || prim[0] || ''
    let id = existing && existing.id
    const extra = (c: Exercise) => {
      c.aliases = normalizeAliases(aliases)
      if (kit.length) c.kit = kit
      else delete c.kit
      if (link) c.url = link
      else delete c.url
    }
    if (existing)
      update(s => {
        const c = (s.customEx || []).find(x => x.id === id)
        if (c) {
          c.n = name
          c.bp = bp
          c.desc = d
          c.tg = tg
          c.sm = sm
          c.muscleGroups = groups
          c.primaries = prim
          c.secondaries = sm
          c.eq = eq
          c.mv = MUSCLE_MODEL
          extra(c)
        }
      })
    else {
      id = 'c' + uid()
      update(s => {
        const c: Exercise = {
          id: id!,
          n: name,
          bp,
          desc: d,
          tg,
          sm,
          muscleGroups: groups,
          primaries: prim,
          secondaries: sm,
          eq,
          custom: true,
          mv: MUSCLE_MODEL
        }
        extra(c)
        ;(s.customEx = s.customEx || []).push(c)
      })
    }
    close()
    toast(existing ? t('Saved') : t('“{0}” created', name))
    onDone && onDone(EXIDX[id!])
  }
  return (
    <>
      <h3>{existing ? t('Edit custom exercise') : t('Create your own exercise')}</h3>
      <div className="muted small" style={{ marginBottom: 12 }}>
        {t('Name it and pick a body part. It works just like any other exercise.')}
      </div>
      <input
        ref={nameRef}
        className="input"
        data-tour="cx-name"
        placeholder={t('Exercise name')}
        maxLength={80}
        value={n}
        onFocus={onNameFocus}
        onChange={e => setN(e.target.value)}
      />
      {aliasesOpen ? (
        <ExerciseAliasesField value={aliases} onChange={setAliases} autoFocus />
      ) : (
        <div>
          <ExerciseAliasesLink names={normalizeAliases(aliases)} onOpen={() => setAliasesOpen(true)} />
        </div>
      )}
      <div className="chips" data-tour="cx-bp" style={{ margin: '12px 0' }}>
        {BODYPARTS.map(b => (
          <button key={b} className={'chip' + (bp === b ? ' on' : '')} onClick={() => setBp(b)}>
            {t(b)}
          </button>
        ))}
      </div>
      <div className="chips" data-tour="cx-eq" style={{ margin: '12px 0' }}>
        {ALL_EQUIPMENT.map(k => (
          <button key={k} className={'chip' + (eq === k ? ' on' : '')} onClick={() => setEq(k)}>
            {t(k)}
          </button>
        ))}
        {/* An imported exercise can carry equipment the list does not have (`custom` from a CSV or
          Hevy import). It stays a chip of its own, picked, so Save does not stop on "Pick equipment". */}
        {storedEq && (
          <button key={storedEq} className={'chip' + (eq === storedEq ? ' on' : '')} onClick={() => setEq(storedEq)}>
            {t(storedEq)}
          </button>
        )}
      </div>
      <KitChips value={kit} onChange={setKit} known={knownKitList} label={t('Needs your own kit (optional)')} />
      {bp && (
        <>
          {bp !== 'cardio' && (
            <MultiSelectRow
              title={t('Primary muscle groups')}
              sheetTitle={t('Primary muscle groups')}
              values={primaries}
              options={chipMuscles.map(m => ({ value: m, label: t(MUSCLE_NAME[m]) }))}
              onToggle={togglePrimary}
              noneLabel={t('No explicit muscle group')}
              doneLabel={t('Done')}
            />
          )}
          <MultiSelectRow
            title={t('Additional muscle groups')}
            sheetTitle={t('Additional muscle groups')}
            values={secondaries}
            options={chipMuscles.filter(m => !primaries.includes(m)).map(m => ({ value: m, label: t(MUSCLE_NAME[m]) }))}
            onToggle={toggleSecondary}
            noneLabel={t('No explicit muscle group')}
            doneLabel={t('Done')}
          />
        </>
      )}
      {bp === 'cardio' && (
        <div className="small dim row" style={{ marginBottom: 10, gap: 5 }}>
          <Icon name="figureRun" style={{ fontSize: 'var(--fs-footnote)' }} />
          {t('Cardio exercises log time + speed instead of weight × reps.')}
        </div>
      )}
      <textarea
        className="input"
        rows={4}
        maxLength={1000}
        placeholder={t('Description (optional): setup, cues, anything you want to remember')}
        style={{ margin: '4px 0 14px' }}
        value={desc}
        onChange={e => setDesc(e.target.value)}
      />
      <div data-tour="cx-media">
        <CustomMediaField url={url} onChange={onMedia} />
      </div>
      <div style={{ height: 14 }} />
      <Button variant="primary" data-tour="cx-save" onClick={save}>
        {existing ? t('Save') : t('Create exercise')}
      </Button>
      {existing && (
        <>
          <div style={{ height: 8 }} />
          <Button
            variant="danger"
            icon="trash"
            onClick={() => {
              close()
              deleteCustomEx(existing)
            }}
          >
            {t('Delete exercise')}
          </Button>
        </>
      )}
    </>
  )
}
export const customExSheet = (
  existing?: Exercise | null,
  onDone?: ((ex: Exercise | undefined) => void) | null,
  prefill?: string
) => ui().openSheet(close => <CustomExForm existing={existing} prefill={prefill} onDone={onDone} close={close} />)

export function deleteCustomEx(ex: Exercise, afterDelete?: () => void) {
  if (S().active?.entries.some(e => e.id === ex.id)) {
    toast(t('Finish your current workout first'))
    return
  }
  confirmSheet({
    title: t('Delete “{0}”?', ex.n),
    message: t('It will be removed from your routines. Already-logged workouts keep their sets.'),
    confirmText: t('Delete'),
    danger: true,
    onConfirm: () => {
      editGymRecords(s => {
        // Keep display and muscle metadata in history before the custom catalogue row disappears.
        const snapshot = exerciseMuscleSnapshot(ex)
        s.workouts.forEach(w =>
          w.entries.forEach(e => {
            if (e.id !== ex.id) return
            e.n = ex.n
            if (!e.muscleSnapshot || !Object.keys(e.muscleSnapshot).length) e.muscleSnapshot = snapshot
          })
        )
        s.customEx = (s.customEx || []).filter(x => x.id !== ex.id)
        s.routines.forEach(r => {
          r.ex = r.ex.filter(e => e.id !== ex.id)
          cleanupSg(r.ex)
        })
        if (s.exWeights) delete s.exWeights[ex.id]
        s.favEx = (s.favEx || []).filter(id => id !== ex.id)
      })
      toast(t('Exercise deleted'))
      afterDelete && afterDelete()
    }
  })
}
