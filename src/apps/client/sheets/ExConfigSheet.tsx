import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store/useStore.ts'
import { exView, viewTarget, storedTarget } from '@forklift/core/ex-unit'
import { isCardio } from '@forklift/core/exercises'
import { defaultConfig, pickedExerciseConfig, modeOf } from '@forklift/core/history'
import { t } from '@forklift/core/i18n'
import { dbLoadOf, dbLoadFor } from '@forklift/core/dumbbells'
import { profileRule } from '@forklift/core/progression'
import WarmupConfig from '../components/WarmupConfig.tsx'
import type { ExCfg, Exercise, Routine } from '@forklift/core/model'
import { LiftKindRow } from './LiftKindRow.tsx'
import { type SetCfg, ProgressionFields } from './ProgressionFields.tsx'
import { Actions } from './ex-config/Actions.tsx'
import { AddedWeight } from './ex-config/AddedWeight.tsx'
import { Backups } from './ex-config/Backups.tsx'
import { draftOf, heldToRange, type SectionProps } from './ex-config/draft.ts'
import { Header, ModePicker } from './ex-config/Header.tsx'
import { Loading } from './ex-config/Loading.tsx'
import { PyramidSets } from './ex-config/PyramidSets.tsx'
import { Rests } from './ex-config/Rests.tsx'
import { configToSave } from './ex-config/save.ts'
import { SetOptions } from './ex-config/SetOptions.tsx'
import { SetType } from './ex-config/SetType.tsx'
import { Targets } from './ex-config/Targets.tsx'
import { S, ui } from './shared.ts'

/** The exercise settings sheet's options past the positional ones. */
export interface ExConfigOpts {
  /** The slot's backups can be edited (a routine's exercise). */
  backups?: boolean
  /** A freestyle session's exercise: 'add' a new one or 'edit' one in it. */
  freestyle?: 'add' | 'edit' | false
  /** Closing without Save keeps what was changed. */
  keepOnClose?: boolean
}
interface ExConfigProps {
  ex: Exercise
  existing?: ExCfg | null
  onSave: (cfg: ExCfg) => void
  onDelete?: (() => void) | null
  onReplace?: (() => void) | null
  close: () => void
  routine?: Routine | null
  initial?: ExCfg | null
  saveLabel?: string | null
  backupsEditable: boolean
  freestyle: 'add' | 'edit' | false
  keepOnClose: boolean
}

/** The sheet's settings as they are edited, and the two ways they are saved. */
function useExConfigDraft({ ex, existing, onSave, close, routine, initial, freestyle, keepOnClose }: ExConfigProps) {
  // Shown and typed in the exercise's own weight unit when it has one (#657, core/ex-unit.ts); the
  // config it opened with and the one it saves are in the profile's.
  const live = useStore(s => s.S)
  // A catalogue cardio exercise logs intervals by default, but it can be counted in sets x reps
  // or timed like any other (#678). A saved duration/speed plan keeps its cardio form even after
  // the catalogue moved its exercise out of cardio (jumping jacks, #717).
  const seedStored = existing || initial || pickedExerciseConfig(ex.id, undefined, live)
  const seed = viewTarget(live, ex.id, seedStored)
  const cardioEx = isCardio(ex.id) || modeOf({ ...seed, id: ex.id }) === 'cardio'
  const [c, setDraft] = useState<ExCfg>(() => {
    const st = exView(live, ex.id)
    const cfg: ExCfg = { ...seed }
    // A session's target carries the meaning of its dumbbell weight as a stamp (core/dumbbells.ts);
    // one that only repeats the exercise's own default is not the slot's choice, so it is not kept.
    if (cfg.dbLoad != null && dbLoadOf(cfg.dbLoad) === dbLoadFor(st, ex.id)) delete cfg.dbLoad
    return heldToRange(cfg, modeOf({ ...cfg, id: ex.id }), { ex, st, routine })
  })
  // Any change made on the sheet marks it changed (#1079). In a live workout (`keepOnClose`) a
  // changed sheet is saved however it closes: swiped away, Back, the backdrop, not only with the
  // button, so a rest time or a per-side switch set mid-set is not lost. Nothing changed, nothing
  // saved; the buttons that leave for something else (edit the exercise) do not save either.
  // (Thanks @lodepav, whose #1213 had the idea.)
  const dirty = useRef(false)
  const done = useRef(false)
  const setC: SetCfg = v => {
    dirty.current = true
    setDraft(v)
  }
  // What it opened with, so a change undone by hand (or a control that only re-set a value) is no change.
  const opened = useRef<string | null>(null)
  if (opened.current == null) opened.current = JSON.stringify(c)
  const d = draftOf({ ex, live, c, setC, routine, freestyle, cardioEx })
  // Keep whatever the other mode already had (sets, weight) and fill only what is missing.
  const setMode = (m: string) =>
    setC(x => {
      // Intervals and sets count different things: crossing into or out of cardio starts from the
      // new mode's own count instead of 1 set of 10 jumping jacks.
      const { sets: _sets, ...rest } = x
      const crossing = (m === 'cardio') !== (modeOf({ ...x, id: ex.id }) === 'cardio')
      const next: ExCfg = { ...defaultConfig(ex.id, m, S()), ...(crossing ? rest : x), mode: m }
      return m === 'reps' ? heldToRange(next, 'reps', d) : next
    })
  // Back in the profile's unit, a number shown and left alone kept exactly as it was stored.
  const commitDraft = () => onSave(storedTarget(useStore.getState().S, ex.id, configToSave(d), seedStored))
  const leave = () => {
    done.current = true
    close()
  }
  const save = () => {
    if (d.stepInvalid) return
    leave()
    commitDraft()
  }
  // The latest draft's save, for the close below to run after the sheet has gone.
  const keep = useRef<(() => void) | null>(null)
  keep.current = () => {
    if (keepOnClose && dirty.current && !done.current && !d.stepInvalid && JSON.stringify(c) !== opened.current) {
      done.current = true
      commitDraft()
    }
  }
  useEffect(() => () => keep.current?.(), [keep])
  return { d, seedStored, setMode, save, leave }
}

// What is asked of the sets: their numbers, their warm-ups, their rests and their options.
function Sets({ d, backupsEditable }: SectionProps & { backupsEditable: boolean }) {
  const { ex, st, c, setC, routine, mode, cardio, bw, pyramid } = d
  const restPause = c.intensifier?.type === 'restpause'
  return (
    <>
      <Targets d={d} />
      {pyramid && <PyramidSets d={d} />}
      {restPause && (
        <div className="small dim" style={{ marginTop: -10, marginBottom: 18 }}>
          {t(
            'Rest-pause always trains as one warm-up set at this rep count, then one rest-pause work set. "Sets" isn’t used here.'
          )}
        </div>
      )}
      {/* Planned warm-ups: the session used to start at the work weight and you added every
        warm-up by hand, every time. Rest-pause is excluded because it builds its own warm-up
        row, and cardio because an interval plan has no load to ramp. */}
      {!cardio && !restPause && <WarmupConfig st={st} ex={ex} c={c} setC={setC} rid={routine?.id} />}
      {mode === 'time' && !bw && (
        <div className="small dim" style={{ marginBottom: 18 }}>
          {t('A timer runs while you hold the set. Leave the weight at 0 for bodyweight holds.')}
        </div>
      )}
      {!cardio && <LiftKindRow ex={ex} />}
      <Rests d={d} />
      {backupsEditable && <Backups d={d} />}
      {!cardio && <SetOptions d={d} />}
      {bw && <AddedWeight d={d} />}
      {mode === 'reps' && !pyramid && <SetType d={d} />}
    </>
  )
}

function ExConfig(props: ExConfigProps) {
  const { ex, existing, onDelete, onReplace, saveLabel, backupsEditable, keepOnClose } = props
  const { d, seedStored, setMode, save, leave } = useExConfigDraft(props)
  const { c, setC, st, mode, routine, freestyle } = d
  return (
    <>
      <Header ex={ex} />
      <ModePicker mode={mode} setMode={setMode} cardioEx={d.cardioEx} />
      <Sets d={d} backupsEditable={backupsEditable} />
      <Loading d={d} seedStored={seedStored} />
      {d.pyramid ? (
        <div className="small dim" style={{ marginBottom: 18 }}>
          {t('Weight is up to you: pyramid sets are not progressed automatically.')}
        </div>
      ) : (
        <ProgressionFields
          ex={ex}
          mode={mode}
          c={c}
          setC={setC}
          routine={routine}
          unit={st.unit}
          perSide={d.perSide}
          bw={d.bw}
          fallback={profileRule(st)}
          freestyle={routine ? false : freestyle}
        />
      )}
      <textarea
        className="input"
        rows={3}
        maxLength={500}
        style={{ marginBottom: 18 }}
        placeholder={t(
          'Note (optional): loading cues, "bar only, then +1 plate/side each set", anything worth remembering'
        )}
        value={c.note || ''}
        onChange={e => setC(x => ({ ...x, note: e.target.value }))}
      />
      {/* What saving does, when it is neither of the two usual things: the routine editor's
        Replace (#110) seeds this sheet with the slot it replaces, and saving puts the exercise
        into that slot. */}
      <Actions
        ex={ex}
        saveLabel={saveLabel || (keepOnClose ? t('Done') : existing ? t('Save') : t('Add to routine'))}
        saveOff={d.stepInvalid}
        save={save}
        leave={leave}
        onReplace={onReplace}
        onDelete={onDelete}
      />
    </>
  )
}

// `opts.backups`: the routine editor's sheet, where the slot's planned substitutes are picked.
// `opts.keepOnClose`: the live workout's, which saves a changed draft however it is closed (#1079).
export const exConfigSheet = (
  ex: Exercise,
  existing: ExCfg | null | undefined,
  onSave: (cfg: ExCfg) => void,
  onDelete?: (() => void) | null,
  routine?: Routine | null,
  initial?: ExCfg | null,
  onReplace?: (() => void) | null,
  saveLabel?: string | null,
  opts: ExConfigOpts = {}
) =>
  ui().openSheet(close => (
    <ExConfig
      ex={ex}
      existing={existing}
      initial={initial}
      onSave={onSave}
      onDelete={onDelete}
      onReplace={onReplace}
      routine={routine}
      saveLabel={saveLabel}
      backupsEditable={!!opts.backups}
      freestyle={opts.freestyle === 'add' || opts.freestyle === 'edit' ? opts.freestyle : false}
      keepOnClose={!!opts.keepOnClose}
      close={close}
    />
  ))
