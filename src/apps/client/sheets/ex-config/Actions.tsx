import type { Exercise } from '@forklift/core/model'
import { isCustomEx } from '@forklift/core/exercises'
import { t } from '@forklift/core/i18n'
import { Button } from '../../components/ui.tsx'
import { customExSheet } from '../CustomExerciseSheet.tsx'

interface ActionsProps {
  ex: Exercise
  saveLabel: string
  saveOff: boolean
  save: () => void
  /** Closes without saving what was changed. */
  leave: () => void
  onReplace?: (() => void) | null
  onDelete?: (() => void) | null
}
/** Save, and what else can be done with the exercise or its slot. */
export function Actions({ ex, saveLabel, saveOff, save, leave, onReplace, onDelete }: ActionsProps) {
  return (
    <>
      <Button variant="primary" disabled={saveOff} onClick={save}>
        {saveLabel}
      </Button>
      {isCustomEx(ex) && (
        <>
          <div style={{ height: 8 }} />
          <Button
            icon="pencil"
            onClick={() => {
              leave()
              customExSheet(ex)
            }}
          >
            {t('Edit or delete this exercise')}
          </Button>
        </>
      )}
      {/* The routine editor's counterpart to a workout's Swap (#110): another exercise in this
        slot, with the slot's sets, reps, weight, rule and note kept (core/routines.ts). What was
        changed on this sheet and not saved is left behind, as closing it would. */}
      {onReplace && (
        <>
          <div style={{ height: 8 }} />
          <Button
            icon="swap"
            onClick={() => {
              leave()
              onReplace()
            }}
          >
            {t('Replace exercise')}
          </Button>
        </>
      )}
      {onDelete && (
        <>
          <div style={{ height: 8 }} />
          <Button
            variant="danger"
            onClick={() => {
              leave()
              onDelete()
            }}
          >
            {t('Remove from routine')}
          </Button>
        </>
      )}
    </>
  )
}
