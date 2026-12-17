import { editGymRecords } from '../store/gym-records.ts'
import { exerciseNameText } from '@forklift/core/format'
import { t, tn } from '@forklift/core/i18n'
import { mergeExercise, undoMerge, mergePreview, mergeBlocked } from '@forklift/core/exercise-merge'
import type { Exercise } from '@forklift/core/model'
import { confirmSheet } from './ConfirmSheet.tsx'
import { exercisePicker } from './ExercisePicker.tsx'
import { S, toast, ui } from './shared.ts'

// Merge into… (#656): pick the exercise this one's history goes to, see what moves, confirm; the
// toast's Undo puts it all back (core/exercise-merge.ts).
export function mergeExerciseFlow(ex: Exercise, afterMerge?: () => void) {
  if (S().active?.entries.some(e => e.id === ex.id)) {
    toast(t('Finish your current workout first'))
    return
  }
  const name = exerciseNameText(ex)
  const picker = exercisePicker(
    (target: Exercise) => {
      picker.close()
      const live = S()
      const why = mergeBlocked(live, ex.id, target.id)
      if (why) {
        toast(t(why))
        return
      }
      const p = mergePreview(live, ex.id, target.id)
      const into = exerciseNameText(target)
      const moves = [
        p.workouts && tn('{0} workout', '{0} workouts', p.workouts),
        p.routines && tn('{0} routine', '{0} routines', p.routines),
        p.programmes && tn('{0} programme', '{0} programmes', p.programmes)
      ].filter(Boolean)
      confirmSheet({
        title: t('Merge into “{0}”?', into),
        message: [
          moves.length
            ? t('{0} move to “{1}”, with every set, note and record.', moves.join(', '), into)
            : t('Nothing is logged or planned with it yet.'),
          p.custom
            ? t('Then “{0}” is deleted.', name)
            : t('Then “{0}” is hidden from your lists, and searching for it finds “{1}”.', name, into)
        ].join(' '),
        confirmText: t('Merge'),
        onConfirm: () => {
          let undo: ReturnType<typeof mergeExercise>['undo'] | null = null
          try {
            editGymRecords(s => {
              undo = mergeExercise(s, ex.id, target.id, { names: [name] }).undo
            })
          } catch (e) {
            toast(t((e as Error).message))
            return
          }
          afterMerge && afterMerge()
          ui().toast(t('Merged into “{0}”', into), {
            action: t('Undo'),
            onAction: () => {
              if (undo) editGymRecords(s => undoMerge(s, undo))
            }
          })
        }
      })
    },
    { title: t('Merge into…'), actionIcon: 'merge' }
  )
}
